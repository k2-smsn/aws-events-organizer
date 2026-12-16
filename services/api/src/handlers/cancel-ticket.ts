import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { releaseHold } from "../lib/tickets/hold-release";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey, ticketKey } from "../lib/core/keys";
import { enqueueRefunds } from "../lib/payments/refund-queue";
import { studentRefundItems } from "../lib/payments/refund-items";
import { syncSoldOut } from "../lib/events/sold-out";
import { CANCEL_ITEM, cancelFreeItems, planCancel } from "../lib/tickets/ticket-cancel";

// A transaction that fails only because another one touches the same item at that instant is retried.
const MAX_ATTEMPTS = 8;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// DELETE /events/{eventId}/tickets: the caller gives up their OWN ticket for this event. A student has one ticket per event,
// so no ticket id is needed and nobody can touch another student's ticket.
// An unpaid hold is deleted and its place goes back at once, answer 200 released.
// A confirmed FREE ticket is marked cancelled and its place goes back at once, answer 200 cancelled. Once it is checked in, 409.
// A confirmed PAID ticket inside its refund window becomes refund_pending and its payment is queued for a full refund, answer
// 200 refund_pending. The place goes back on sale when PayMongo accepts the refund. Outside the window, or with no refund
// policy, 409.
// A confirmed ticket that is cancelled also gives the student a ticket cancelled note in the same transaction. A hold that is
// given up gives none.
// planCancel in lib/tickets/ticket-cancel.ts decides, the same rule the ticket list uses for canCancel.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const eventId = event.pathParameters?.eventId;
  if (!eventId) return json(400, { error: "eventId is required" });

  const now = new Date().toISOString();

  for (let attempt = 1; ; attempt++) {
    // Consistent reads: the decision depends on the ticket's and the event's current state.
    const [ticketRes, eventRes] = await Promise.all([
      ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, userId), ConsistentRead: true })),
      ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true })),
    ]);
    const ticket = ticketRes.Item;
    const ev = eventRes.Item;
    const plan = planCancel(ticket, ev, now);
    if (plan.action === "refuse") return json(plan.status, { error: plan.error });

    // Any plan other than refuse means planCancel found a ticket.
    const tierId = ticket!.tierId as string;

    if (plan.action === "release") {
      const outcome = await releaseHold(eventId, { userId, tierId, holdExpiresAt: ticket!.holdExpiresAt as string });
      if (outcome === "released") return json(200, { eventId, status: "released" });
      // "gone": the hold was confirmed or released by someone else meanwhile; "conflict": another writer was in the way.
      // Either way read again and decide again.
    } else if (plan.action === "refund") {
      try {
        await ddb.send(new TransactWriteCommand({ TransactItems: studentRefundItems({ eventId, userId, paymentId: plan.paymentId, eventTitle: ev!.title as string, amountCents: ticket!.pricePaidCents as number, now }) }));
        // Fast path: queue the refund now. If this fails the payment is still flagged, and the sweeper queues it within minutes.
        try {
          await enqueueRefunds(process.env.REFUND_QUEUE_URL as string, [plan.paymentId]);
        } catch (err) {
          console.error("could not queue the refund, the sweeper will", plan.paymentId, err);
        }
        return json(200, { eventId, status: "refund_pending" });
      } catch (err) {
        if (!isTransactionCanceled(err)) throw err;
        // The ticket, its payment or the event changed (or a conflict): the next round re-reads and explains it.
      }
    } else {
      try {
        await ddb.send(new TransactWriteCommand({ TransactItems: cancelFreeItems({ eventId, userId, tierId, eventTitle: ev!.title as string, now }) }));
        // The ticket is cancelled. Only a "sold out" event can change its badge (cancelling can only turn it off).
        // Best effort: a failure here must not fail the cancellation.
        if (ev!.soldOut === true) {
          try {
            await syncSoldOut(eventId);
          } catch (err) {
            console.error("syncSoldOut failed", err);
          }
        }
        return json(200, { eventId, status: "cancelled" });
      } catch (err) {
        if (!isTransactionCanceled(err)) throw err;
        const codes = cancellationCodes(err);
        const ticketOrEventFailed =
          codes[CANCEL_ITEM.ticket] === "ConditionalCheckFailed" || codes[CANCEL_ITEM.event] === "ConditionalCheckFailed";
        if (!ticketOrEventFailed && codes[CANCEL_ITEM.tier] === "ConditionalCheckFailed") {
          // taken or sold would go below 1: the counters were already wrong. Refuse rather than make them worse.
          console.error("cancel refused: tier counters inconsistent", eventId, tierId);
          return json(500, { error: "Could not cancel the ticket" });
        }
        // Otherwise the ticket or event changed (or a conflict): the next round re-reads and explains it.
      }
    }

    if (attempt >= MAX_ATTEMPTS) return json(503, { error: "Please try again." });
    await sleep(20 * attempt + Math.random() * 40);
  }
};
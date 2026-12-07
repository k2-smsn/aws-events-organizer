import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isConditionFailed, isTransactionCanceled, TABLE } from "../core/db";
import { readEventTitle } from "./event-title";
import { releaseHold } from "../tickets/hold-release";
import { ticketKey } from "../core/keys";
import { noteItem } from "../notifications/notification-items";
import { eventRecalledText } from "../notifications/notification-rules";
import { RECALL_REFUND_ITEM, recallRefundItems } from "../payments/refund-items";
import { emptyCounts, planRecallTicket, RECALL_CANCEL_ITEM, recallCancelItems, refundPendingUpdate, ticketsQuery, type RecallCounts } from "./recall-rules";

// A ticket that keeps changing under us (a payment confirming, another run) is re-read and decided again, this many times.
const MAX_ROUNDS = 6;

// Handles ONE ticket of a recalled event. Every change is conditional on the ticket's current status, so this is safe to
// repeat: a ticket that is already dealt with is skipped, and one that changed since we read it is read again.
const processTicket = async (eventId: string, first: Record<string, unknown>, now: string, counts: RecallCounts, eventTitle: string | undefined): Promise<void> => {
  const userId = first.userId as string;
  let ticket: Record<string, unknown> | undefined = first;

  for (let round = 0; round < MAX_ROUNDS && ticket; round++) {
    const action = planRecallTicket(ticket);
    if (action === "skip") {
      counts.skipped++;
      return;
    }

    if (action === "release") {
      // The student's note rides in the release transaction, so it exists exactly when the hold was released by THIS call.
      const note = noteItem({ userId, now, text: eventRecalledText(eventTitle, { outcome: "released" }), refs: { eventId } });
      const outcome = await releaseHold(eventId, { userId, tierId: ticket.tierId as string, holdExpiresAt: ticket.holdExpiresAt as string }, [note]);
      if (outcome === "released") {
        counts.released++;
        return;
      }
      // "gone" (confirmed, cancelled or deleted meanwhile) or "conflict": read again and decide again.
    } else if (action === "cancel") {
      try {
        await ddb.send(new TransactWriteCommand({ TransactItems: recallCancelItems({ eventId, userId, tierId: ticket.tierId as string, eventTitle, now }) }));
        counts.cancelled++;
        return;
      } catch (err) {
        if (!isTransactionCanceled(err)) throw err;
        const codes = cancellationCodes(err);
        if (codes[RECALL_CANCEL_ITEM.tier] === "ConditionalCheckFailed" && codes[RECALL_CANCEL_ITEM.ticket] !== "ConditionalCheckFailed") {
          // taken or sold would go below 1: the counters were already wrong. Retrying cannot fix that: record it and go on.
          console.error("recall: tier counters inconsistent, ticket left as it is", eventId, userId);
          counts.failed++;
          return;
        }
      }
    } else {
      const paymentId = ticket.paymentId as string | undefined;
      try {
        if (paymentId) {
          // The ticket and its payment change together: a refund_pending ticket always has a refund owed.
          await ddb.send(new TransactWriteCommand({ TransactItems: recallRefundItems({ eventId, userId, paymentId, eventTitle, amountCents: ticket.pricePaidCents as number, now }) }));
        } else {
          console.warn("recall: paid ticket without a payment record, marked refund_pending only", eventId, userId);
          await ddb.send(new UpdateCommand(refundPendingUpdate({ eventId, userId, now })));
        }
        counts.refundPending++;
        return;
      } catch (err) {
        if (paymentId && isTransactionCanceled(err)) {
          const codes = cancellationCodes(err);
          if (codes[RECALL_REFUND_ITEM.payment] === "ConditionalCheckFailed" && codes[RECALL_REFUND_ITEM.ticket] !== "ConditionalCheckFailed") {
            // The ticket is fine but its payment is not "paid" (already flagged or refunded): nothing a retry can fix.
            console.error("recall: payment not in the paid state, ticket left as it is", eventId, userId);
            counts.failed++;
            return;
          }
        } else if (!isConditionFailed(err)) throw err;
      }
    }

    ticket = (await ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, userId), ConsistentRead: true }))).Item;
    if (!ticket) {
      counts.skipped++; // deleted meanwhile (for example by the TTL backstop): nothing left to do
      return;
    }
  }
  console.error("recall: ticket still changing after several rounds", eventId, userId);
  counts.failed++;
};

// Processes every ticket of a recalled event: holds released, free tickets cancelled, paid tickets marked refund_pending.
// Tickets are read page by page (consistently) and handled one after another. Returns what it did. Every student whose ticket
// changes gets a note in the same transaction; the event's title for it is read once, best effort.
export const processRecall = async (eventId: string, now: string): Promise<RecallCounts> => {
  const counts = emptyCounts();
  const eventTitle = await readEventTitle(eventId);
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(ticketsQuery(eventId, startKey)));
    for (const ticket of page.Items ?? []) await processTicket(eventId, ticket, now, counts, eventTitle);
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return counts;
};
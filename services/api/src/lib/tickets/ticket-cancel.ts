import type { TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import { eventMetaKey, tierKey, ticketKey } from "../core/keys";
import { noteItem } from "../notifications/notification-items";
import { ticketCancelledText } from "../notifications/notification-rules";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];
type Item = Record<string, unknown>;

// What cancelling a ticket means for the student's ticket, decided from the ticket and its event.
// release: the ticket is an unpaid HOLD. Delete it and give its place back. Always allowed, even after the event started.
// cancel: a confirmed FREE ticket, not checked in. Mark it cancelled and give the place back.
// refund: a confirmed PAID ticket inside its refund window. It becomes refund_pending and its payment is queued for a full
// refund. The place goes back on sale when PayMongo accepts the refund, not now.
// refuse: nothing to do. status and error are the HTTP answer.
export type CancelPlan =
  | { action: "release" }
  | { action: "cancel" }
  | { action: "refund"; paymentId: string }
  | { action: "refuse"; status: 404 | 409; error: string };

// ONE rule, used by DELETE /events/{eventId}/tickets and by the canCancel flag of the ticket list, so they can never disagree.
// A ticket that was checked in at the door can no longer be cancelled or refunded by the student.
export const planCancel = (ticket: Item | undefined, event: Item | undefined, now: string): CancelPlan => {
  if (!ticket) return { action: "refuse", status: 404, error: "Ticket not found" };
  switch (ticket.status) {
    case "held":
      return { action: "release" };
    case "cancelled":
      return { action: "refuse", status: 409, error: "This ticket is already cancelled" };
    case "refunded":
      return { action: "refuse", status: 409, error: "This ticket was already refunded" };
    case "refund_pending":
      return { action: "refuse", status: 409, error: "A refund for this ticket is already in progress" };
    case "confirmed": {
      // Checked in at the door: the ticket was used, so it can no longer be given up (a refund or a recall is a different matter).
      if (ticket.checkedInAt !== undefined) return { action: "refuse", status: 409, error: "This ticket was already used to check in, so it cannot be cancelled" };
      if (!event) return { action: "refuse", status: 404, error: "Event not found" };
      if (event.status !== "published") {
        return { action: "refuse", status: 409, error: "This event is no longer on sale, so its tickets cannot be cancelled here" };
      }
      if ((event.startsAt as string) <= now) {
        return { action: "refuse", status: 409, error: "This event has already started; tickets can no longer be cancelled" };
      }
      if ((ticket.pricePaidCents as number) === 0) return { action: "cancel" };

      // A paid ticket. refundableUntil was fixed at purchase from the event's refund policy, and missing means no refunds.
      const until = ticket.refundableUntil as string | undefined;
      if (until === undefined) return { action: "refuse", status: 409, error: "This ticket is not refundable" };
      if (until < now) return { action: "refuse", status: 409, error: "The refund window for this ticket has ended" };
      const paymentId = ticket.paymentId as string | undefined;
      if (paymentId === undefined) {
        return { action: "refuse", status: 409, error: "This ticket has no online payment on record, so it cannot be refunded here. Please contact the organizers" };
      }
      return { action: "refund", paymentId };
    }
    default:
      return { action: "refuse", status: 409, error: "This ticket cannot be cancelled" };
  }
};

// Positions of the items in the cancel transaction.
export const CANCEL_ITEM = { ticket: 0, tier: 1, event: 2, note: 3 } as const;

// The cancel transaction for a confirmed FREE ticket, the exact reverse of a free claim. All four or none:
// Item 0, the ticket: confirmed AND free AND not checked in becomes cancelled. The record stays and still shows in my
// tickets. Buying again overwrites it.
// Item 1, the tier: taken and sold each go down by 1, because a confirmed ticket was counted in both. The guards refuse to
// go below zero.
// Item 2, the event: a ConditionCheck that the event is still published and has not started. Nothing is written.
// Item 3, the note: the student's ticket cancelled note.
export const cancelFreeItems = (p: { eventId: string; userId: string; tierId: string; eventTitle?: string; now: string }): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: ticketKey(p.eventId, p.userId),
      UpdateExpression: "SET #status = :cancelled, #cancelledAt = :now",
      ConditionExpression: "#status = :confirmed AND #price = :zero AND attribute_not_exists(#checkedInAt)",
      ExpressionAttributeNames: { "#status": "status", "#cancelledAt": "cancelledAt", "#price": "pricePaidCents", "#checkedInAt": "checkedInAt" },
      ExpressionAttributeValues: { ":cancelled": "cancelled", ":confirmed": "confirmed", ":zero": 0, ":now": p.now },
    },
  },
  {
    Update: {
      TableName: TABLE,
      Key: tierKey(p.eventId, p.tierId),
      UpdateExpression: "SET #taken = #taken - :one, #sold = #sold - :one",
      ConditionExpression: "#taken >= :one AND #sold >= :one",
      ExpressionAttributeNames: { "#taken": "taken", "#sold": "sold" },
      ExpressionAttributeValues: { ":one": 1 },
    },
  },
  {
    ConditionCheck: {
      TableName: TABLE,
      Key: eventMetaKey(p.eventId),
      ConditionExpression: "#status = :published AND #startsAt > :now",
      ExpressionAttributeNames: { "#status": "status", "#startsAt": "startsAt" },
      ExpressionAttributeValues: { ":published": "published", ":now": p.now },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: ticketCancelledText(p.eventTitle), refs: { eventId: p.eventId } }),
];
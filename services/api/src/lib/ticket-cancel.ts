import type { TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "./db";
import { eventMetaKey, tierKey, ticketKey } from "./keys";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];
type Item = Record<string, unknown>;

// What cancelling a ticket means for the student's ticket, decided from the ticket and its event.
//   release = the ticket is an unpaid HOLD: delete it and give its capacity back (always allowed, even after the event started)
//   cancel  = a confirmed FREE ticket: mark it cancelled and give the capacity back
//   refuse  = nothing to do; status/error are the HTTP answer
export type CancelPlan =
  | { action: "release" }
  | { action: "cancel" }
  | { action: "refuse"; status: 404 | 409; error: string };

// ONE rule, used by DELETE /events/{eventId}/tickets and by the canCancel flag of the ticket list, so they can never disagree.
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
      if (!event) return { action: "refuse", status: 404, error: "Event not found" };
      // A paid ticket is given back through a refund (Step 8 of the build: payments), not here.
      if ((ticket.pricePaidCents as number) > 0) {
        return { action: "refuse", status: 409, error: "Cancelling a paid ticket needs a refund, which is not available yet" };
      }
      if (event.status !== "published") {
        return { action: "refuse", status: 409, error: "This event is no longer on sale, so its tickets cannot be cancelled here" };
      }
      if ((event.startsAt as string) <= now) {
        return { action: "refuse", status: 409, error: "This event has already started; tickets can no longer be cancelled" };
      }
      return { action: "cancel" };
    }
    default:
      return { action: "refuse", status: 409, error: "This ticket cannot be cancelled" };
  }
};

// Positions of the three items in the cancel transaction.
export const CANCEL_ITEM = { ticket: 0, tier: 1, event: 2 } as const;

// The cancel transaction for a confirmed FREE ticket (the exact reverse of a free claim). All three or none:
//   0 ticket: confirmed AND free -> cancelled. The record stays (it still shows in "my tickets"); a re-buy overwrites it.
//   1 tier:   taken - 1 and sold - 1 (a confirmed ticket was counted in both); the guards refuse to go below zero.
//   2 event:  ConditionCheck that the event is still published and has not started (nothing is written)
export const cancelFreeItems = (p: { eventId: string; userId: string; tierId: string; now: string }): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: ticketKey(p.eventId, p.userId),
      UpdateExpression: "SET #status = :cancelled, #cancelledAt = :now",
      ConditionExpression: "#status = :confirmed AND #price = :zero",
      ExpressionAttributeNames: { "#status": "status", "#cancelledAt": "cancelledAt", "#price": "pricePaidCents" },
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
];
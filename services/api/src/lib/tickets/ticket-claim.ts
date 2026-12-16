import type { TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import { eventMetaKey, holdGsi3, ticketGsi1, ticketKey, tierKey } from "../core/keys";
import { noteItem } from "../notifications/notification-items";
import { ticketConfirmedText } from "../notifications/notification-rules";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

export type ClaimParams = {
  eventId: string;
  orgId: string;
  userId: string;
  tierId: string;
  startsAt: string;
  // The event's end, the ticket's place in the student's list (GSI1).
  endsAt: string;
  // The event's title, for the student's "ticket confirmed" note (a FREE claim only).
  eventTitle: string;
  pricePaidCents: number;
  now: string;
  // Present for a PAID ticket: the claim creates a held ticket (reserves a slot) instead of a confirmed one.
  hold?: { expiresAt: string; ttl: number; refundableUntil: string | null };
};

// The claim transaction. Order matters, because CLAIM_ITEM in ticket-rules.ts names these positions.
// Item 0, the tier: only while taken is below capacity, the last ticket guard. A free claim adds 1 to taken AND sold,
// because it is confirmed at once. A paid claim, p.hold, adds 1 to taken only, because the place is reserved and nothing is
// sold yet.
// Item 1, the ticket: creates the student's ticket, confirmed, or held with its expiry. Allowed only if none exists or the
// old one was cancelled or refunded, which buying again replaces. Confirmed, held and refund_pending tickets block it.
// Item 2, the event: a ConditionCheck that the event is still published and has not started. Nothing is written.
// Item 3, the note, for FREE claims only, because that ticket is confirmed at once: the student's ticket confirmed note. A
// paid claim writes no note. Its ticket is only held, and the note comes when the payment confirms it, see payment-items.ts.
// DynamoDB applies all of them or none, so two students can never both take the last ticket, a claim racing an unpublish
// or recall cannot slip through, and a confirmed ticket always has its note.
export const claimItems = (p: ClaimParams): TransactItem[] => {
  const base = {
    ...ticketKey(p.eventId, p.userId),
    ...ticketGsi1(p.userId, p.endsAt),
    eventId: p.eventId,
    orgId: p.orgId,
    userId: p.userId,
    tierId: p.tierId,
    // For a held ticket this is the amount DUE, worked out on the server now. The payment confirms it.
    pricePaidCents: p.pricePaidCents,
    startsAt: p.startsAt,
    createdAt: p.now,
  };
  const { hold } = p;
  // A held ticket carries: holdExpiresAt (the real expiry), ttl (Unix seconds, TTL backstop), and the sparse GSI3
  // keys that list expired holds. Confirming it removes ttl and the GSI3 keys. "ttl" is reserved, so it is only
  // ever written as an item attribute here (no expression names it).
  const ticketItem = hold
    ? {
        ...base,
        status: "held",
        holdExpiresAt: hold.expiresAt,
        ttl: hold.ttl,
        ...holdGsi3(p.eventId, hold.expiresAt),
        ...(hold.refundableUntil !== null && { refundableUntil: hold.refundableUntil }),
      }
    : { ...base, status: "confirmed", confirmedAt: p.now };

  return [
    {
      Update: {
        TableName: TABLE,
        Key: tierKey(p.eventId, p.tierId),
        UpdateExpression: hold ? "SET #taken = #taken + :one" : "SET #taken = #taken + :one, #sold = #sold + :one",
        ConditionExpression: "#taken < #capacity",
        // "capacity" is a DynamoDB reserved word, so every attribute name is an alias (tests/expressions.test.ts checks this).
        ExpressionAttributeNames: hold
          ? { "#taken": "taken", "#capacity": "capacity" }
          : { "#taken": "taken", "#sold": "sold", "#capacity": "capacity" },
        ExpressionAttributeValues: { ":one": 1 },
      },
    },
    {
      Put: {
        TableName: TABLE,
        Item: ticketItem,
        ConditionExpression: "attribute_not_exists(PK) OR #status IN (:cancelled, :refunded)",
        ExpressionAttributeNames: { "#status": "status" },
        ExpressionAttributeValues: { ":cancelled": "cancelled", ":refunded": "refunded" },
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
    ...(hold ? [] : [noteItem({ userId: p.userId, now: p.now, text: ticketConfirmedText(p.eventTitle), refs: { eventId: p.eventId } })]),
  ];
};
import type { TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "./db";
import { eventMetaKey, holdGsi3, ticketGsi1, ticketKey, tierKey } from "./keys";
import { newNotificationId, notificationPut } from "./notification-items";
import { ticketConfirmedText } from "./notification-rules";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

export type ClaimParams = {
  eventId: string;
  orgId: string;
  userId: string;
  tierId: string;
  startsAt: string;
  // The event's title, for the student's "ticket confirmed" note (a FREE claim only).
  eventTitle: string;
  pricePaidCents: number;
  now: string;
  // Present for a PAID ticket: the claim creates a held ticket (reserves a slot) instead of a confirmed one.
  hold?: { expiresAt: string; ttl: number; refundableUntil: string | null };
};

// The claim transaction. Order matters: CLAIM_ITEM in ticket-rules.ts names these positions.
//   0 tier:   only while taken < capacity (the last-ticket guard). A free claim adds 1 to taken AND sold (confirmed
//             at once); a paid claim (p.hold) adds 1 to taken only: the slot is reserved, nothing is sold yet.
//   1 ticket: create the student's ticket (confirmed, or held with its expiry); allowed only if none exists, or the
//             old one was cancelled/refunded (a re-buy replaces it; confirmed, held and refund_pending tickets block)
//   2 event:  ConditionCheck that the event is still published and has not started (nothing is written)
//   3 note:   FREE claims only (the ticket is confirmed at once): the student's inbox note "ticket confirmed". A paid claim
//             writes no note: its ticket is only held, and the note comes when the payment confirms it (payment-items.ts).
// DynamoDB applies all of them or none, so two students can never both take the last ticket, a claim
// racing an unpublish or recall cannot slip through, and a confirmed ticket always has its note.
export const claimItems = (p: ClaimParams): TransactItem[] => {
  const base = {
    ...ticketKey(p.eventId, p.userId),
    ...ticketGsi1(p.userId, p.startsAt),
    eventId: p.eventId,
    orgId: p.orgId,
    userId: p.userId,
    tierId: p.tierId,
    // For a held ticket this is the amount DUE (computed server-side now); payment confirms it in Step 8.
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
    ...(hold
      ? []
      : [
          notificationPut({
            userId: p.userId,
            id: newNotificationId(p.now),
            now: p.now,
            text: ticketConfirmedText(p.eventTitle),
            refs: { eventId: p.eventId },
          }),
        ]),
  ];
};
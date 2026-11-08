import { QueryCommand, UpdateCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { ddb, isConditionFailed, TABLE } from "./db";
import { eventMetaKey, eventPk, holdGsi3, ticketGsi1, ticketKey, TIER_PREFIX, tierKey } from "./keys";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

export type ClaimParams = {
  eventId: string;
  orgId: string;
  userId: string;
  tierId: string;
  startsAt: string;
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
// DynamoDB applies all three or none, so two students can never both take the last ticket, and a claim
// racing an unpublish or recall cannot slip through.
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
  ];
};

// The event update that sets the soldOut flag, only while the event is still published.
export const soldOutUpdateInput = (eventId: string) => ({
  TableName: TABLE,
  Key: eventMetaKey(eventId),
  UpdateExpression: "SET #soldOut = :yes",
  ConditionExpression: "#status = :published",
  ExpressionAttributeNames: { "#soldOut": "soldOut", "#status": "status" },
  ExpressionAttributeValues: { ":yes": true, ":published": "published" },
});

// Sets the event's stored soldOut flag once EVERY tier has sold == capacity (holds never count).
// Runs after a claim committed, as a separate write: it depends on all tiers, and it only drives the
// "Sold out" badge, never whether a ticket can be bought (the tier counters decide that).
// The re-read is consistent, so the claim that fills the last tier always sees every earlier confirmation.
export const refreshSoldOut = async (eventId: string): Promise<void> => {
  const tiers = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      ExpressionAttributeValues: { ":pk": eventPk(eventId), ":prefix": TIER_PREFIX },
      ConsistentRead: true,
    })
  );
  const items = tiers.Items ?? [];
  if (items.length === 0 || !items.every((t) => (t.sold as number) >= (t.capacity as number))) return;
  try {
    await ddb.send(new UpdateCommand(soldOutUpdateInput(eventId)));
  } catch (err) {
    if (!isConditionFailed(err)) throw err; // the event stopped being published meanwhile: nothing to flag
  }
};
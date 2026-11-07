import { QueryCommand, UpdateCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { ddb, isConditionFailed, TABLE } from "./db";
import { eventMetaKey, eventPk, ticketGsi1, ticketKey, TIER_PREFIX, tierKey } from "./keys";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

export type ClaimParams = {
  eventId: string;
  orgId: string;
  userId: string;
  tierId: string;
  startsAt: string;
  pricePaidCents: number;
  now: string;
};

// The claim transaction. Order matters: CLAIM_ITEM in ticket-rules.ts names these positions.
//   0 tier:   taken and sold both +1, only while taken < capacity (the last-ticket guard)
//   1 ticket: create the student's ticket; allowed only if none exists, or the old one was cancelled/refunded
//             (a re-buy replaces it; confirmed, held and refund_pending tickets block)
//   2 event:  ConditionCheck that the event is still published and has not started (nothing is written)
// DynamoDB applies all three or none, so two students can never both take the last ticket, and a claim
// racing an unpublish or recall cannot slip through.
export const claimItems = (p: ClaimParams): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: tierKey(p.eventId, p.tierId),
      UpdateExpression: "SET #taken = #taken + :one, #sold = #sold + :one",
      ConditionExpression: "#taken < #capacity",
      // "capacity" is a DynamoDB reserved word, so every attribute name is an alias (tests/expressions.test.ts checks this).
      ExpressionAttributeNames: { "#taken": "taken", "#sold": "sold", "#capacity": "capacity" },
      ExpressionAttributeValues: { ":one": 1 },
    },
  },
  {
    Put: {
      TableName: TABLE,
      Item: {
        ...ticketKey(p.eventId, p.userId),
        ...ticketGsi1(p.userId, p.startsAt),
        eventId: p.eventId,
        orgId: p.orgId,
        userId: p.userId,
        tierId: p.tierId,
        status: "confirmed",
        pricePaidCents: p.pricePaidCents,
        startsAt: p.startsAt,
        createdAt: p.now,
        confirmedAt: p.now,
      },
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
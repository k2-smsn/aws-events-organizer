import { QueryCommand, TransactWriteCommand, type QueryCommandInput, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "./db";
import { holdPk, ticketKey, tierKey } from "./keys";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

// Releasing a hold means: delete the held ticket AND give its slot back (tier taken -1), in ONE transaction.
// DynamoDB has no timers, so nothing releases a hold by itself: the next buyer does it (lazy release, see
// claim-ticket.ts), and the stream backstop in 7b catches holds nobody ran into.

// An expired hold as listed by GSI3.
export type ExpiredHold = { userId: string; tierId: string; holdExpiresAt: string };

// Positions of the two items in the release transaction.
export const RELEASE_ITEM = { ticket: 0, tier: 1 } as const;

// At most this many holds are released per claim attempt (each release is one transaction, and a Lambda has a time limit).
export const MAX_RELEASES = 25;
// A tier's expired holds are read from GSI3 in pages; give up looking after this many pages.
const MAX_PAGES = 5;

// The release transaction.
//   0 ticket: delete it, but only if it is still the SAME hold (status held AND the expiry we saw). A hold that was
//             confirmed, cancelled or already released by someone else fails here, so a slot is never given back twice.
//   1 tier:   taken - 1, guarded by taken > sold: a hold is counted in taken but never in sold, so taken must be
//             higher than sold. If it is not, the counters are already wrong and we refuse to make them worse.
export const releaseHoldItems = (eventId: string, hold: ExpiredHold): TransactItem[] => [
  {
    Delete: {
      TableName: TABLE,
      Key: ticketKey(eventId, hold.userId),
      ConditionExpression: "#status = :held AND #holdExpiresAt = :seen",
      ExpressionAttributeNames: { "#status": "status", "#holdExpiresAt": "holdExpiresAt" },
      ExpressionAttributeValues: { ":held": "held", ":seen": hold.holdExpiresAt },
    },
  },
  {
    Update: {
      TableName: TABLE,
      Key: tierKey(eventId, hold.tierId),
      UpdateExpression: "SET #taken = #taken - :one",
      ConditionExpression: "#taken > #sold",
      ExpressionAttributeNames: { "#taken": "taken", "#sold": "sold" },
      ExpressionAttributeValues: { ":one": 1 },
    },
  },
];

export type ReleaseOutcome = "released" | "gone" | "conflict";

// Runs the release transaction.
//   released = this call released the hold
//   gone     = the hold was no longer there as we saw it (someone else released or confirmed it): nothing to do
//   conflict = another transaction was touching the same item at that instant: try again later
export const releaseHold = async (eventId: string, hold: ExpiredHold): Promise<ReleaseOutcome> => {
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: releaseHoldItems(eventId, hold) }));
    return "released";
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
    const codes = cancellationCodes(err);
    if (codes[RELEASE_ITEM.ticket] === "ConditionalCheckFailed") return "gone";
    if (codes[RELEASE_ITEM.tier] === "ConditionalCheckFailed") {
      console.error("hold release refused: tier counters inconsistent", eventId, hold);
      return "gone";
    }
    return "conflict";
  }
};

// Query on the sparse GSI3: this event's holds that expired before `now`, only those of one tier.
// No Limit on purpose: a Limit would count items BEFORE the tier filter and could return nothing while matches exist.
export const expiredHoldsQuery = (eventId: string, tierId: string, now: string, startKey?: Record<string, unknown>): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI3",
  KeyConditionExpression: "#pk = :pk AND #sk < :now",
  FilterExpression: "#tierId = :tierId",
  ProjectionExpression: "#userId, #tierId, #holdExpiresAt",
  ExpressionAttributeNames: { "#pk": "GSI3PK", "#sk": "GSI3SK", "#tierId": "tierId", "#userId": "userId", "#holdExpiresAt": "holdExpiresAt" },
  ExpressionAttributeValues: { ":pk": holdPk(eventId), ":now": now, ":tierId": tierId },
  ...(startKey && { ExclusiveStartKey: startKey }),
});

// Lists up to `max` expired holds of one tier.
export const findExpiredHolds = async (eventId: string, tierId: string, now: string, max: number = MAX_RELEASES): Promise<ExpiredHold[]> => {
  const found: ExpiredHold[] = [];
  let key: Record<string, unknown> | undefined;
  for (let page = 0; page < MAX_PAGES && found.length < max; page++) {
    const result = await ddb.send(new QueryCommand(expiredHoldsQuery(eventId, tierId, now, key)));
    for (const item of result.Items ?? []) {
      found.push({ userId: item.userId as string, tierId: item.tierId as string, holdExpiresAt: item.holdExpiresAt as string });
    }
    key = result.LastEvaluatedKey;
    if (!key) break;
  }
  return found.slice(0, max);
};

// Lazy release for a full tier: release its expired holds one after another (they all update the same tier
// item, so running them in parallel would only make them collide). found > 0 means the claim is worth retrying.
export const releaseExpiredHolds = async (eventId: string, tierId: string, now: string): Promise<{ found: number; released: number }> => {
  const holds = await findExpiredHolds(eventId, tierId, now);
  let released = 0;
  for (const hold of holds) {
    if ((await releaseHold(eventId, hold)) === "released") released++;
  }
  return { found: holds.length, released };
};
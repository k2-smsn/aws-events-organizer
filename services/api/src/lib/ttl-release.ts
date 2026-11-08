import { TransactWriteCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "./db";
import { releasedGuardKey, tierKey } from "./keys";
import type { TtlHold } from "./ttl-hold";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

// How long the "already released" guard lives. The stream redelivers a record for at most 24 hours, so 3 days is ample.
export const GUARD_DAYS = 3;

// Positions of the two items in the release transaction.
export const TTL_RELEASE_ITEM = { guard: 0, tier: 1 } as const;

// The stream backstop: AWS deleted an unpaid hold by TTL (deleting an item changes no counter), so its slot is given back here.
//   0 guard: Put the "already released" marker. It fails if the marker exists, i.e. this hold was already released
//            (the stream delivered the record twice, or a batch was retried from an earlier record).
//   1 tier:  taken - 1, only while taken > sold. A hold is counted in taken but not in sold, so taken must be higher than
//            sold; if it is not, the counters are already wrong and we refuse to make them worse.
// Same tier update as releaseHoldItems in hold-release.ts (a test keeps the two identical).
export const ttlReleaseItems = (hold: TtlHold, nowSeconds: number): TransactItem[] => [
  {
    Put: {
      TableName: TABLE,
      Item: {
        ...releasedGuardKey(hold.eventId, hold.userId, hold.holdExpiresAt),
        eventId: hold.eventId,
        userId: hold.userId,
        tierId: hold.tierId,
        holdExpiresAt: hold.holdExpiresAt,
        // Unix seconds; DynamoDB's TTL feature removes the marker after GUARD_DAYS.
        ttl: nowSeconds + GUARD_DAYS * 86_400,
      },
      ConditionExpression: "attribute_not_exists(PK)",
    },
  },
  {
    Update: {
      TableName: TABLE,
      Key: tierKey(hold.eventId, hold.tierId),
      UpdateExpression: "SET #taken = #taken - :one",
      ConditionExpression: "#taken > #sold",
      ExpressionAttributeNames: { "#taken": "taken", "#sold": "sold" },
      ExpressionAttributeValues: { ":one": 1 },
    },
  },
];

//   released     = the slot was given back
//   duplicate    = already released earlier: nothing to do
//   inconsistent = the tier counters do not allow it (logged); retrying cannot help, so it counts as handled
export type TtlOutcome = "released" | "duplicate" | "inconsistent";

// Runs the release. A transaction conflict (another writer on the tier item at that instant) or any other error
// is thrown on purpose: the handler reports the record as failed and Lambda retries it later (the guard makes that safe).
export const releaseExpiredByTtl = async (hold: TtlHold, nowSeconds: number): Promise<TtlOutcome> => {
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: ttlReleaseItems(hold, nowSeconds) }));
    return "released";
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
    const codes = cancellationCodes(err);
    if (codes[TTL_RELEASE_ITEM.guard] === "ConditionalCheckFailed") return "duplicate";
    if (codes[TTL_RELEASE_ITEM.tier] === "ConditionalCheckFailed") {
      console.error("ttl release refused: tier counters inconsistent", hold);
      return "inconsistent";
    }
    throw err;
  }
};
import type { TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import { tierKey } from "../core/keys";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

// Gives ONE held place back to a tier, taken minus 1. Used by every path that releases a hold: the lazy release in
// hold-release.ts, the TTL stream backstop in ttl-release.ts, and through them the cancel and recall flows.
// A hold is counted in taken but never in sold, so taken must be higher than sold. If it is not, the counters are already
// wrong and the update is refused with ConditionalCheckFailed rather than making them worse.
// taken and sold are aliased like every attribute name, and tests/lib/expressions.test.ts checks this.
export const releaseTierSlot = (eventId: string, tierId: string): TransactItem => ({
  Update: {
    TableName: TABLE,
    Key: tierKey(eventId, tierId),
    UpdateExpression: "SET #taken = #taken - :one",
    ConditionExpression: "#taken > #sold",
    ExpressionAttributeNames: { "#taken": "taken", "#sold": "sold" },
    ExpressionAttributeValues: { ":one": 1 },
  },
});
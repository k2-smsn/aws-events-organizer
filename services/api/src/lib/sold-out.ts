import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { isConditionFailed, ddb, TABLE } from "./db";
import { eventMetaKey, eventPk, TIER_PREFIX } from "./keys";

// The event's stored soldOut flag is true only when EVERY tier has sold == capacity (holds never count).
export const soldOutValue = (tiers: { sold?: unknown; capacity?: unknown }[]): boolean =>
  tiers.length > 0 && tiers.every((t) => (t.sold as number) >= (t.capacity as number));

// Writes the flag, only while the event is still published.
export const soldOutSyncInput = (eventId: string, flag: boolean) => ({
  TableName: TABLE,
  Key: eventMetaKey(eventId),
  UpdateExpression: "SET #soldOut = :flag",
  ConditionExpression: "#status = :published",
  ExpressionAttributeNames: { "#soldOut": "soldOut", "#status": "status" },
  ExpressionAttributeValues: { ":flag": flag, ":published": "published" },
});

// Sets the flag to what the tiers say NOW (true or false). Used after a cancellation, which can only turn it off.
// The tiers are re-read consistently, so a re-buy that fills the tier again at the same moment is seen.
// Display only (the tier counters decide purchases) and best effort: callers must not fail because of it.
export const syncSoldOut = async (eventId: string): Promise<void> => {
  const tiers = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      ExpressionAttributeValues: { ":pk": eventPk(eventId), ":prefix": TIER_PREFIX },
      ConsistentRead: true,
    })
  );
  try {
    await ddb.send(new UpdateCommand(soldOutSyncInput(eventId, soldOutValue(tiers.Items ?? []))));
  } catch (err) {
    if (!isConditionFailed(err)) throw err; // the event stopped being published meanwhile: nothing to flag
  }
};
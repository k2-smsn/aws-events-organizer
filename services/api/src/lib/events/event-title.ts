import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../core/db";
import { eventMetaKey } from "../core/keys";

// The event's title for a note. Best effort: the money or ticket change is more important than the wording of its note, so a
// failed or empty read gives undefined (the note then says "the event") instead of failing the work.
export const readEventTitle = async (eventId: string): Promise<string | undefined> => {
  try {
    const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ProjectionExpression: "#title", ExpressionAttributeNames: { "#title": "title" } }));
    return found.Item?.title as string | undefined;
  } catch (err) {
    console.error("event title read failed", eventId, err);
    return undefined;
  }
};

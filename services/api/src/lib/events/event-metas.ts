import { BatchGetCommand, type BatchGetCommandInput } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../core/db";
import { eventMetaKey } from "../core/keys";

type Item = Record<string, unknown>;

// One BatchGet of the event META items of a page of tickets (at most 50 distinct ids, under BatchGet's limit of 100).
// Only the fields a ticket row needs. Every attribute name is aliased: location and status are reserved words.
export const eventMetasInput = (eventIds: string[]): BatchGetCommandInput => ({
  RequestItems: {
    [TABLE]: {
      Keys: eventIds.map(eventMetaKey),
      ProjectionExpression: "#eventId, #title, #location, #startsAt, #endsAt, #status, #tierSummary",
      ExpressionAttributeNames: {
        "#eventId": "eventId",
        "#title": "title",
        "#location": "location",
        "#startsAt": "startsAt",
        "#endsAt": "endsAt",
        "#status": "status",
        "#tierSummary": "tierSummary",
      },
    },
  },
});

// Event items by eventId. An unprocessed key, which is rare, simply leaves that event out, and its rows show null event fields.
export const loadEventMetas = async (eventIds: string[]): Promise<Map<string, Item>> => {
  const unique = [...new Set(eventIds)];
  const metas = new Map<string, Item>();
  if (unique.length === 0) return metas;
  const res = await ddb.send(new BatchGetCommand(eventMetasInput(unique)));
  for (const item of res.Responses?.[TABLE] ?? []) metas.set(item.eventId as string, item);
  return metas;
}; 
import { BatchGetCommand, GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { holdersQuery, tierCounts, tiersQuery, toHolders } from "../lib/events/attendance";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { badCursorResponse, isBadCursor } from "../lib/events/event-view";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey, userProfileKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { decodeCursor, encodeCursor } from "../lib/core/paging";

type Item = Record<string, unknown>;

// A cursor holds the table key of the last ticket read.
const CURSOR_ATTRS = ["PK", "SK"];

// The holders' names, best effort: keys DynamoDB leaves unprocessed are asked once more, and a failed read gives no names
// (the rows then say "Name not available") instead of failing the dashboard.
const readNames = async (userIds: string[]): Promise<Map<string, string>> => {
  const names = new Map<string, string>();
  if (userIds.length === 0) return names;
  let keys: Record<string, unknown>[] = userIds.map(userProfileKey);
  try {
    for (let round = 0; round < 2 && keys.length > 0; round++) {
      const result = await ddb.send(
        new BatchGetCommand({ RequestItems: { [TABLE]: { Keys: keys, ProjectionExpression: "userId, #name", ExpressionAttributeNames: { "#name": "name" } } } })
      );
      for (const p of result.Responses?.[TABLE] ?? []) names.set(String(p.userId), String(p.name));
      keys = result.UnprocessedKeys?.[TABLE]?.Keys ?? [];
    }
  } catch (err) {
    console.error("holder names read failed", err);
  }
  return names;
};

// GET /orgs/{orgId}/events/{eventId}/attendance: the attendance dashboard for officers with dashboard.view. The Director has
// every permission. A read, so allowed while the org is inactive. The event must belong to the org in the path.
// Answers the counts per tier and in total, from the tier counters, and one page of ticket holders, names A to Z within the
// page. all=true also lists cancelled and refunded tickets. cursor, the nextCursor of the previous page, continues.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  const eventId = event.pathParameters?.eventId;
  if (!orgId || !eventId) return json(400, { error: "orgId and eventId are required" });

  const qs = event.queryStringParameters;
  if (qs?.all !== undefined && qs.all !== "true" && qs.all !== "false") return json(400, { error: "all: must be true or false" });
  let startKey: Record<string, string> | undefined;
  if (qs?.cursor !== undefined) {
    const cursor = decodeCursor(qs.cursor, CURSOR_ATTRS);
    if (!cursor) return json(400, { error: "cursor: invalid" });
    startKey = cursor;
  }

  const access = await requireOrgAccess(orgId, userId, "dashboard.view", { whileInactive: true });
  if (!access.ok) return access.response;

  try {
    const [found, tierResult, page] = await Promise.all([
      ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true })),
      ddb.send(new QueryCommand(tiersQuery(eventId))),
      ddb.send(new QueryCommand(holdersQuery({ eventId, all: qs?.all === "true", ...(startKey && { startKey }) }))),
    ]);
    if (!found.Item || found.Item.orgId !== orgId) return json(404, { error: "Event not found" });

    const tiers = (tierResult.Items ?? []) as Item[];
    const tickets = (page.Items ?? []) as Item[];
    const names = await readNames([...new Set(tickets.map((t) => String(t.userId)))]);
    const tierNames = new Map(tiers.map((t) => [String(t.tierId), String(t.name)]));
    return json(200, {
      ...tierCounts(tiers),
      holders: toHolders(tickets, names, tierNames),
      nextCursor: page.LastEvaluatedKey ? encodeCursor(page.LastEvaluatedKey) : null,
    });
  } catch (err) {
    // A cursor that belongs to another partition (or was edited) is refused by DynamoDB itself.
    if (isBadCursor(err)) return badCursorResponse();
    throw err;
  }
};

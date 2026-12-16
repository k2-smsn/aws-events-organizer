import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { orgLogsQuery, toLogRow } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb } from "../lib/core/db";
import { badCursorResponse, isBadCursor } from "../lib/events/event-view";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { encodeCursor, parseListQuery } from "../lib/core/paging";

// A cursor holds the table key of the last entry read.
const CURSOR_ATTRS = ["PK", "SK"];

// GET /orgs/{orgId}/logs: the org's activity log, newest first: who did what, with each edited field before and after.
// Needs logs.view in THIS org, which the Director has. The global admin gets no shortcut, because the admin runs the system,
// not the orgs. An admin with no such role in this org is refused like anyone else. The admin's own actions are still logged.
// limit, 1 to 50 with 20 as the default, and cursor, the nextCursor of the previous page, page through it.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  const access = await requireOrgAccess(orgId, userId, "logs.view", { whileInactive: true }); // a read: allowed while inactive
  if (!access.ok) return access.response;

  const parsed = parseListQuery(event.queryStringParameters, CURSOR_ATTRS);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { limit, cursor } = parsed.query;

  try {
    const res = await ddb.send(new QueryCommand(orgLogsQuery({ orgId, limit, ...(cursor && { startKey: cursor }) })));
    return json(200, {
      entries: (res.Items ?? []).map(toLogRow),
      nextCursor: res.LastEvaluatedKey ? encodeCursor(res.LastEvaluatedKey) : null,
    });
  } catch (err) {
    // A cursor that belongs to another partition (or was edited) is refused by DynamoDB itself.
    if (isBadCursor(err)) return badCursorResponse();
    throw err;
  }
};

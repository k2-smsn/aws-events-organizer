import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { badCursorResponse, isBadCursor } from "../lib/events/event-view";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { moneyTotalsKey } from "../lib/core/keys";
import { moneyLinesQuery, toMoneyLine, toTotals } from "../lib/payments/money-ledger";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { encodeCursor, parseListQuery } from "../lib/core/paging";
import { PERMISSIONS } from "../lib/orgs/permissions";

// A cursor holds the table key of the last line read.
const CURSOR_ATTRS = ["PK", "SK"];

// GET /orgs/{orgId}/money: the org's money ledger. The totals in, out and net, and the lines, newest first: each ticket sale
// or membership fee that came in and each refund that went out, with the cause. For OFFICERS only: the Director or anyone
// holding a role with at least one permission, which is exactly what asking for any of them means. The global admin gets no
// shortcut, like the activity log. A read, so allowed while the org is inactive.
// limit, 1 to 50 with 20 as the default, and cursor, the nextCursor of the previous page, page through the lines. The totals
// come every time.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  const access = await requireOrgAccess(orgId, userId, PERMISSIONS, { whileInactive: true });
  if (!access.ok) return access.response;

  const parsed = parseListQuery(event.queryStringParameters, CURSOR_ATTRS);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { limit, cursor } = parsed.query;

  try {
    const [totals, page] = await Promise.all([
      ddb.send(new GetCommand({ TableName: TABLE, Key: moneyTotalsKey(orgId), ConsistentRead: true })),
      ddb.send(new QueryCommand(moneyLinesQuery({ orgId, limit, ...(cursor && { startKey: cursor }) }))),
    ]);
    return json(200, {
      totals: toTotals(totals.Item),
      lines: (page.Items ?? []).map(toMoneyLine),
      nextCursor: page.LastEvaluatedKey ? encodeCursor(page.LastEvaluatedKey) : null,
    });
  } catch (err) {
    // A cursor that belongs to another partition (or was edited) is refused by DynamoDB itself.
    if (isBadCursor(err)) return badCursorResponse();
    throw err;
  }
};

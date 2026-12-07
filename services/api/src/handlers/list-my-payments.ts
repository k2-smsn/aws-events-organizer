import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb } from "../lib/core/db";
import { loadEventMetas } from "../lib/events/event-metas";
import { badCursorResponse, isBadCursor, loadOrgNames } from "../lib/events/event-view";
import { json } from "../lib/core/http";
import { isOwnCursor, MY_PAYMENTS_CURSOR, myPaymentsQuery, toPaymentRow } from "../lib/payments/my-payments";
import { encodeCursor, parseListQuery } from "../lib/core/paging";

// GET /me/payments: the caller's own payments, tickets and membership fees, newest first, with their state, paid, refund
// pending or refunded, and canRefund for a fee still inside its 28 day window. limit, 1 to 50 with 20 as the default, and
// cursor, the nextCursor of the previous page, page through the list. Each row names its event or org, read in one batch per page.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const parsed = parseListQuery(event.queryStringParameters, MY_PAYMENTS_CURSOR);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { limit, cursor } = parsed.query;
  if (cursor && !isOwnCursor(cursor, userId)) return badCursorResponse();

  try {
    const res = await ddb.send(new QueryCommand(myPaymentsQuery({ userId, limit, ...(cursor && { startKey: cursor }) })));
    const payments = res.Items ?? [];
    const tickets = payments.filter((p) => p.purpose !== "membership");
    const fees = payments.filter((p) => p.purpose === "membership");
    const [metas, names] = await Promise.all([
      loadEventMetas(tickets.map((p) => p.eventId as string)),
      loadOrgNames(fees.map((p) => p.orgId as string)),
    ]);
    const now = new Date().toISOString();
    const titleOf = (p: Record<string, unknown>): string | null =>
      p.purpose === "membership" ? (names.get(p.orgId as string) ?? null) : ((metas.get(p.eventId as string)?.title as string | undefined) ?? null);
    return json(200, {
      payments: payments.map((p) => toPaymentRow(p, titleOf(p), now)),
      nextCursor: res.LastEvaluatedKey ? encodeCursor(res.LastEvaluatedKey) : null,
    });
  } catch (err) {
    if (isBadCursor(err)) return badCursorResponse();
    throw err;
  }
};

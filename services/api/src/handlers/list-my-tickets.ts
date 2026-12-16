import { getCaller, type ApiEvent } from "../lib/core/auth";
import { badCursorResponse, collectEvents, FAR_FUTURE, FAR_PAST, isBadCursor, loadOrgNames } from "../lib/events/event-view";
import { loadEventMetas } from "../lib/events/event-metas";
import { json } from "../lib/core/http";
import { ticketGsi1, userPk } from "../lib/core/keys";
import { encodeCursor, parseListQuery } from "../lib/core/paging";
import { isVisibleTicket, toTicketRow } from "../lib/tickets/ticket-view";

// A GSI1 cursor holds the table key plus the index key.
const CURSOR_ATTRS = ["PK", "SK", "GSI1PK", "GSI1SK"];

// GET /me/tickets: the caller's own tickets, the event ending soonest first (?past=true: events that already ended, latest first).
// A ticket stays upcoming while its event runs, so Dan can still show his QR code at the door.
// ?limit (1-50, default 20) and ?cursor (the nextCursor of the previous page) page through the list.
// Confirmed, cancelled, refunded and refund_pending tickets are listed with their status, and so are live holds.
// Expired holds are hidden. A page can come back shorter than the limit for that reason; the cursor continues.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const parsed = parseListQuery(event.queryStringParameters, CURSOR_ATTRS);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { limit, past, cursor } = parsed.query;

  const now = new Date().toISOString();
  // A ticket's GSI1 sort key is TICKET#<event end>, so "upcoming" and "past" are two ranges of the same index.
  const nowKey = ticketGsi1(userId, now).GSI1SK;
  const lo = past ? ticketGsi1(userId, FAR_PAST).GSI1SK : nowKey;
  const hi = past ? nowKey : ticketGsi1(userId, FAR_FUTURE).GSI1SK;

  try {
    const page = await collectEvents({
      index: "GSI1",
      keyCondition: "GSI1PK = :pk AND GSI1SK BETWEEN :lo AND :hi",
      values: { ":pk": userPk(userId), ":lo": lo, ":hi": hi },
      forward: !past,
      limit,
      startKey: cursor,
      keep: (item) => isVisibleTicket(item, now),
    });

    const metas = await loadEventMetas(page.items.map((t) => t.eventId as string));
    const names = await loadOrgNames(page.items.map((t) => t.orgId as string));
    return json(200, {
      tickets: page.items.map((t) => toTicketRow(t, metas.get(t.eventId as string), names.get(t.orgId as string) ?? null, now)),
      nextCursor: page.nextKey ? encodeCursor(page.nextKey) : null,
    });
  } catch (err) {
    if (isBadCursor(err)) return badCursorResponse();
    throw err;
  }
};
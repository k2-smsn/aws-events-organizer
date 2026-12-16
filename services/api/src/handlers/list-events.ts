import { getCaller, type ApiEvent } from "../lib/core/auth";
import { badCursorResponse, collectEvents, isBadCursor, loadActiveOrgIds, loadOrgNames, toCard } from "../lib/events/event-view";
import { json } from "../lib/core/http";
import { encodeCursor, parseListQuery } from "../lib/core/paging";

const CURSOR_ATTRS = ["PK", "SK", "GSI2PK", "GSI2SK"];

// GET /events: the public list of PUBLISHED events, soonest first (?past=true: already started, latest first).
// Any signed-in user may call it. Members-only events appear only for active members of the organizing org.
// ?limit (1-50, default 20) and ?cursor (the nextCursor of the previous page) page through the list.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const parsed = parseListQuery(event.queryStringParameters, CURSOR_ATTRS);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { limit, past, cursor } = parsed.query;

  const now = new Date().toISOString();
  // The caller's memberships decide which members-only events show. They are read while the first page of events is
  // read, not before it. The empty catch only stops an early failure from counting as unhandled: awaiting it still throws.
  const memberOrgsLoad = loadActiveOrgIds(userId, now);
  const keep = memberOrgsLoad.then(
    (memberOrgs) => (item: Record<string, unknown>) =>
      item.status === "published" && (item.visibility !== "members" || memberOrgs.has(item.orgId as string))
  );
  keep.catch(() => {});

  try {
    // GSI2 holds only published events (EVENTS / startsAt), already in time order.
    const page = await collectEvents({
      index: "GSI2",
      keyCondition: past ? "GSI2PK = :pk AND GSI2SK < :now" : "GSI2PK = :pk AND GSI2SK >= :now",
      values: { ":pk": "EVENTS", ":now": now },
      forward: !past,
      limit,
      startKey: cursor,
      keep,
    });
    const memberOrgs = await memberOrgsLoad;

    const names = await loadOrgNames(page.items.map((i) => i.orgId as string));
    return json(200, {
      events: page.items.map((i) => toCard(i, names.get(i.orgId as string) ?? null, memberOrgs.has(i.orgId as string), now)),
      nextCursor: page.nextKey ? encodeCursor(page.nextKey) : null,
    });
  } catch (err) {
    if (isBadCursor(err)) return badCursorResponse();
    throw err;
  }
};
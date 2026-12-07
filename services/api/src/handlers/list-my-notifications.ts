import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb } from "../lib/core/db";
import { badCursorResponse, isBadCursor } from "../lib/events/event-view";
import { json } from "../lib/core/http";
import { notificationsQuery } from "../lib/notifications/notification-items";
import { toNotificationRow } from "../lib/notifications/notification-rules";
import { encodeCursor, parseListQuery } from "../lib/core/paging";

// A cursor holds the table key of the last note read.
const CURSOR_ATTRS = ["PK", "SK"];

// GET /me/notifications: the caller's own inbox notes, newest first.
// ?limit (1-50, default 20) and ?cursor (the nextCursor of the previous page) page through the list.
// unreadCount counts the unread notes IN THIS PAGE (the web app asks for 50 and shows "50+" when there is a nextCursor).
// A page that ends exactly at the limit can have a nextCursor and then an empty next page; that is normal.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const parsed = parseListQuery(event.queryStringParameters, CURSOR_ATTRS);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { limit, cursor } = parsed.query;

  try {
    const res = await ddb.send(new QueryCommand(notificationsQuery({ userId, limit, ...(cursor && { startKey: cursor }) })));
    const notifications = (res.Items ?? []).map(toNotificationRow);
    return json(200, {
      notifications,
      unreadCount: notifications.filter((n) => n.readAt === null).length,
      nextCursor: res.LastEvaluatedKey ? encodeCursor(res.LastEvaluatedKey) : null,
    });
  } catch (err) {
    // A cursor that belongs to another partition (or was edited) is refused by DynamoDB itself.
    if (isBadCursor(err)) return badCursorResponse();
    throw err;
  }
};

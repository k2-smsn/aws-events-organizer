import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isConditionFailed } from "../lib/core/db";
import { json } from "../lib/core/http";
import { markReadUpdate, notificationsQuery } from "../lib/notifications/notification-items";
import { NOTIFICATION_WINDOW, parseMarkReadBody } from "../lib/notifications/notification-rules";

// POST /me/notifications/read: mark the caller's own notes as read. Body: exactly one of
//   {"id": "<note id>"}  one note: 200 {marked: 1}; 404 if it does not exist (or expired). Reading twice is fine.
//   {"all": true}        the newest 50 notes (what the bell shows): 200 {marked: <how many were unread>}
// The keys are built from the caller's own id, so nobody can touch another student's notes.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const parsed = parseMarkReadBody(event.body);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { target } = parsed;
  const now = new Date().toISOString();

  if ("id" in target) {
    try {
      await ddb.send(new UpdateCommand(markReadUpdate({ userId, id: target.id, now })));
    } catch (err) {
      if (isConditionFailed(err)) return json(404, { error: "Notification not found" });
      throw err;
    }
    return json(200, { marked: 1 });
  }

  const page = await ddb.send(new QueryCommand(notificationsQuery({ userId, limit: NOTIFICATION_WINDOW })));
  const unread = (page.Items ?? []).filter((item) => item.readAt === undefined);
  const done = await Promise.all(
    unread.map(async (item) => {
      try {
        await ddb.send(new UpdateCommand(markReadUpdate({ userId, id: item.id as string, now })));
        return 1;
      } catch (err) {
        if (isConditionFailed(err)) return 0; // it expired between the read and the update
        throw err;
      }
    })
  );
  return json(200, { marked: done.reduce<number>((sum, n) => sum + n, 0) });
};

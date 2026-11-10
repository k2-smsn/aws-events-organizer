import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, isConditionFailed, TABLE } from "../lib/db";
import { parseRecallBody, recallBlocker, recallUpdateInput } from "../lib/event-recall";
import { json } from "../lib/http";
import { eventMetaKey } from "../lib/keys";
import { requireOrgAccess } from "../lib/org-access";

// POST /orgs/{orgId}/events/{eventId}/recall {reason}: recall a published event that has not started. Needs events.recall
// in the event's org (the Director has it; the admin group does not). FINAL: a recalled event is never published again.
// This is Phase A only, and instant: the event becomes "recalled" and leaves the public list. New purchases are refused from
// that moment on. The tickets already sold are dealt with afterwards (holds released, free tickets cancelled, paid
// tickets refunded), which is not part of this request.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const { orgId, eventId } = event.pathParameters ?? {};
  if (!orgId || !eventId) return json(400, { error: "orgId and eventId are required" });

  const access = await requireOrgAccess(orgId, userId, "events.recall");
  if (!access.ok) return access.response;

  const parsed = parseRecallBody(event.body);
  if (!parsed.ok) return json(400, { error: parsed.error });

  const now = new Date().toISOString();
  const read = async () => (await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }))).Item;

  const blocked = recallBlocker(await read(), orgId, now);
  if (blocked) return json(blocked.status, { error: blocked.error });

  try {
    await ddb.send(new UpdateCommand(recallUpdateInput(eventId, userId, parsed.reason, now)));
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    // The event changed between our read and the write (another recall, an unpublish, the start time passed): say what it is now.
    const again = recallBlocker(await read(), orgId, now);
    if (again) return json(again.status, { error: again.error });
    return json(409, { error: "The event changed while you were recalling it. Reload it and try again." });
  }

  return json(200, { eventId, status: "recalled", recalledAt: now });
};
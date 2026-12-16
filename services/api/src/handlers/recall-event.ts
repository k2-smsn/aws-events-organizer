import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { parseRecallBody, recallBlocker, recallItems } from "../lib/events/event-recall";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";

// A transaction that fails only because another one touches the same item at that instant (a ticket claim checks this
// event item too) is retried.
const MAX_ATTEMPTS = 5;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// POST /orgs/{orgId}/events/{eventId}/recall {reason}: recall a published event that has not started. Needs events.recall
// in the event's org (the Director has it; the admin group does not). FINAL: a recalled event is never published again.
// Phase A, instant: ONE transaction makes the event "recalled" (it leaves the public list, new purchases are refused) and
// stores a job item. The job item's insertion shows up in the table stream and starts process-recall, which deals with the
// tickets already sold (holds released, free tickets cancelled, paid tickets marked for refund). That is not part of this request.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const { orgId, eventId } = event.pathParameters ?? {};
  if (!orgId || !eventId) return json(400, { error: "orgId and eventId are required" });

  const access = await requireOrgAccess(orgId, userId, "events.recall");
  if (!access.ok) return access.response;

  const parsed = parseRecallBody(event.body);
  if (!parsed.ok) return json(400, { error: parsed.error });

  const now = new Date().toISOString();
  const read = async () => (await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }))).Item;

  const stored = await read();
  const blocked = recallBlocker(stored, orgId, now);
  if (blocked) return json(blocked.status, { error: blocked.error });

  const items = [
    ...recallItems({ eventId, orgId, recalledBy: userId, reason: parsed.reason, now }),
    // The activity log: who recalled the event, and why (the reason the students were told).
    logItem({
      orgId,
      action: "event.recalled",
      actor: orgActor(userId, access.access),
      now,
      target: { eventId, name: stored!.title as string },
      details: { reason: parsed.reason },
    }),
  ];
  for (let attempt = 1; ; attempt++) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      break;
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      if (cancellationCodes(err).includes("ConditionalCheckFailed")) {
        // The event changed between the read and the write, by another recall, an unpublish or the start time passing. Say what it is now.
        const again = recallBlocker(await read(), orgId, now);
        if (again) return json(again.status, { error: again.error });
        return json(409, { error: "The event changed while you were recalling it. Reload it and try again." });
      }
      // Only a conflict is left: try again.
      if (attempt >= MAX_ATTEMPTS) return json(503, { error: "Please try again." });
      await sleep(20 * attempt + Math.random() * 40);
    }
  }

  return json(200, { eventId, status: "recalled", recalledAt: now });
};
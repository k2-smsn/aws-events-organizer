import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { fieldChanges, logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { checkEventTimes } from "../lib/events/event-model";
import { updateEventSchema } from "../lib/events/events";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventGsi1, eventMetaKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { parseBody } from "../lib/core/validate";

// Edits an event. Needs events.manage in the event's org. The Director has it, the admin group does not.
// A draft accepts any field in the body: title, description, location, startsAt, endsAt and refundPolicy.
// A published event accepts the description only, because it cannot affect anyone's money, time or location.
// A recalled event accepts nothing.
// Visibility and tiers have their own routes.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, eventId } = event.pathParameters ?? {};
  if (!orgId || !eventId) return json(400, { error: "orgId and eventId are required" });

  const access = await requireOrgAccess(orgId, callerId, "events.manage");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, updateEventSchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const changes = parsed.data;

  // A consistent read, so the edit is checked against the latest stored event.
  const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }));
  const stored = found.Item;
  // The event must belong to the org in the URL, or a manager of one org could edit another org's events.
  if (!stored || stored.orgId !== orgId) return json(404, { error: "Event not found" });

  if (stored.status === "recalled") {
    return json(409, { error: "This event was recalled and can no longer be edited" });
  }
  const isDraft = stored.status === "draft";
  if (!isDraft && Object.keys(changes).some((k) => k !== "description")) {
    return json(409, {
      error: "A published event can only change its description. Unpublish it first (possible only before any ticket is taken) or recall it.",
    });
  }

  // Validate the final times (stored values merged with the edit). Early-bird deadlines come from the
  // tierSummary copy on the event item, so no tier reads are needed.
  const startsAt: string = changes.startsAt ?? stored.startsAt;
  const endsAt: string = changes.endsAt ?? stored.endsAt;
  if (changes.startsAt !== undefined || changes.endsAt !== undefined) {
    const problem = checkEventTimes(startsAt, endsAt, stored.tierSummary ?? []);
    if (problem) return json(400, { error: problem });
  }

  // One SET clause per sent field. Every attribute name is aliased (#x) so reserved words such as
  // "location" and "status" can never break the expression.
  const names: Record<string, string> = { "#status": "status", "#updatedAt": "updatedAt" };
  const now = new Date().toISOString();
  const values: Record<string, unknown> = { ":now": now, ":status": stored.status };
  const sets = ["#updatedAt = :now"];
  for (const [field, value] of Object.entries(changes)) {
    names[`#${field}`] = field;
    values[`:${field}`] = value;
    sets.push(`#${field} = :${field}`);
  }
  // The org's event list is sorted by start time, so a new start time moves the GSI1 sort key too.
  if (changes.startsAt !== undefined) {
    names["#gsi1sk"] = "GSI1SK";
    values[":gsi1sk"] = eventGsi1(orgId, startsAt).GSI1SK;
    sets.push("#gsi1sk = :gsi1sk");
  }

  // The write only succeeds if the event still has the status it was checked against. A draft must also be unchanged since
  // the read, by updatedAt, so a concurrent edit makes this fail instead of overwriting it.
  let condition = "#status = :status";
  if (isDraft) {
    condition += " AND #updatedAt = :seen";
    values[":seen"] = stored.updatedAt;
  }

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: TABLE,
              Key: eventMetaKey(eventId),
              UpdateExpression: `SET ${sets.join(", ")}`,
              ConditionExpression: condition,
              ExpressionAttributeNames: names,
              ExpressionAttributeValues: values,
            },
          },
          // The activity log: who edited the event, and each sent field before and after.
          logItem({
            orgId,
            action: "event.updated",
            actor: orgActor(callerId, access.access),
            now,
            target: { eventId, name: (changes.title ?? stored.title) as string },
            changes: fieldChanges(stored, changes),
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) {
      return json(409, { error: "The event changed while you were editing it. Reload it and try again." });
    }
    throw err;
  }

  // The event as it is now: the stored one with the edit applied (the write succeeded, so nothing else changed it).
  const e: Record<string, unknown> = { ...stored, ...changes, updatedAt: now };
  return json(200, {
    eventId,
    orgId,
    title: e.title,
    description: e.description,
    location: e.location,
    startsAt: e.startsAt,
    endsAt: e.endsAt,
    visibility: e.visibility,
    status: e.status,
    refundPolicy: e.refundPolicy,
    updatedAt: e.updatedAt,
  });
};
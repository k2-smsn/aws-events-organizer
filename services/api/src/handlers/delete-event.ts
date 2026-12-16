import { GetCommand, QueryCommand, TransactWriteCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey, eventPk, TICKET_PREFIX, tierKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { deleteQuietly } from "../lib/core/s3";

const CHANGED = "The event changed while you were editing it. Reload it and try again.";

// Delete a DRAFT event together with its tier items. Needs events.manage in the event's org.
// Published events must be unpublished first (only possible before any ticket exists); recalled events are
// kept as a record. Any ticket item at all blocks the delete, so no ticket record is ever orphaned.
// A cover image file is deleted after the event is gone (a failed file delete only leaves an unused file behind).
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, eventId } = event.pathParameters ?? {};
  if (!orgId || !eventId) return json(400, { error: "orgId and eventId are required" });

  const access = await requireOrgAccess(orgId, callerId, "events.manage");
  if (!access.ok) return access.response;

  const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }));
  const stored = found.Item;
  // The event must belong to the org in the URL.
  if (!stored || stored.orgId !== orgId) return json(404, { error: "Event not found" });

  if (stored.status === "recalled") {
    return json(409, { error: "A recalled event is kept as a record and cannot be deleted" });
  }
  if (stored.status !== "draft") {
    return json(409, {
      error: "Only a draft can be deleted. Unpublish it first (possible only before any ticket is taken) or recall it.",
    });
  }

  // Any ticket item (even a cancelled one) blocks the delete. Consistent read, one item is enough.
  const anyTicket = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :t)",
      ExpressionAttributeValues: { ":pk": eventPk(eventId), ":t": TICKET_PREFIX },
      Limit: 1,
      ConsistentRead: true,
    })
  );
  if ((anyTicket.Items?.length ?? 0) > 0) {
    return json(409, { error: "This event has ticket records and cannot be deleted" });
  }

  // One transaction deletes the event and every tier, at most 11 items. The event delete holds only while the event is still
  // the draft that was read, with status and updatedAt unchanged. A concurrent publish or tier edit fails the whole
  // transaction, so a tier can never be left behind without its event.
  const tierIds: string[] = (stored.tierSummary ?? []).map((t: { tierId: string }) => t.tierId);
  const items: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
    {
      Delete: {
        TableName: TABLE,
        Key: eventMetaKey(eventId),
        ConditionExpression: "#status = :draft AND #u = :seen",
        ExpressionAttributeNames: { "#status": "status", "#u": "updatedAt" },
        ExpressionAttributeValues: { ":draft": "draft", ":seen": stored.updatedAt },
      },
    },
    ...tierIds.map((tierId) => ({ Delete: { TableName: TABLE, Key: tierKey(eventId, tierId) } })),
    // The activity log keeps a record of the deleted draft (the event item itself is gone).
    logItem({
      orgId,
      action: "event.deleted",
      actor: orgActor(callerId, access.access),
      now: new Date().toISOString(),
      target: { eventId, name: stored.title as string },
      details: { startsAt: stored.startsAt as string, tiers: tierIds.length },
    }),
  ];

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: items }));
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: CHANGED });
    throw err;
  }
  // The delete was conditional on updatedAt, which every cover change bumps, so coverKey is the cover that was deleted.
  if (typeof stored.coverKey === "string") await deleteQuietly(stored.coverKey);
  return json(200, { eventId, deleted: true });
};
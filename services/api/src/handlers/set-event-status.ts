import { GetCommand, QueryCommand, TransactWriteCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { setEventStatusSchema } from "../lib/events/event-status";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventGsi2, eventMetaKey, eventPk, TICKET_PREFIX, tierKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { orgNotInactiveCheck } from "../lib/orgs/org-deactivation";
import { ORG_INACTIVE_ERROR } from "../lib/orgs/org-status";
import { parseBody } from "../lib/core/validate";

const CHANGED = "The event changed while you were editing it. Reload it and try again.";
const TICKETS_EXIST = "Tickets already exist for this event, so it can no longer be unpublished. Recall it instead.";

// Publishes a draft event or moves a published event back to draft. Needs events.manage in the event's org.
// Publishing gives the event the GSI2 attributes, which puts it in the public list.
// Back to draft is allowed only while no ticket exists, and removes the GSI2 attributes.
// Asking for the status the event already has changes nothing, 200 with changed false. Recalled events cannot change.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, eventId } = event.pathParameters ?? {};
  if (!orgId || !eventId) return json(400, { error: "orgId and eventId are required" });

  const access = await requireOrgAccess(orgId, callerId, "events.manage");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, setEventStatusSchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const target = parsed.data.status;

  const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }));
  const stored = found.Item;
  // The event must belong to the org in the URL.
  if (!stored || stored.orgId !== orgId) return json(404, { error: "Event not found" });

  if (stored.status === "recalled") {
    return json(409, { error: "This event was recalled and can no longer be published or unpublished" });
  }
  if (stored.status === target) return json(200, { eventId, status: target, changed: false });

  const now = new Date().toISOString();
  // The activity log entry of this change: who published or unpublished which event.
  const log = logItem({
    orgId,
    action: target === "published" ? "event.published" : "event.unpublished",
    actor: orgActor(callerId, access.access),
    now,
    target: { eventId, name: stored.title as string },
  });

  // PUBLISH
  if (target === "published") {
    if (stored.startsAt <= now) {
      return json(409, { error: "The event start is in the past. Move startsAt to the future before publishing." });
    }
    try {
      // Valid only if the event is still the draft that was just checked, with status and updatedAt unchanged, so an edit that
      // lands between the read and this write cannot be published unchecked. Item 1 holds only while the org is not inactive, so
      // a deactivation at the same moment either sees this event and recalls it, or refuses it.
      await ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: TABLE,
                Key: eventMetaKey(eventId),
                UpdateExpression: "SET #status = :published, #u = :now, GSI2PK = :g2pk, GSI2SK = :g2sk",
                ConditionExpression: "#status = :draft AND #u = :seen",
                ExpressionAttributeNames: { "#status": "status", "#u": "updatedAt" },
                ExpressionAttributeValues: {
                  ":published": "published",
                  ":draft": "draft",
                  ":now": now,
                  ":seen": stored.updatedAt,
                  ":g2pk": eventGsi2(stored.startsAt).GSI2PK,
                  ":g2sk": eventGsi2(stored.startsAt).GSI2SK,
                },
              },
            },
            orgNotInactiveCheck(orgId),
            log,
          ],
        })
      );
    } catch (err) {
      if (isTransactionCanceled(err)) {
        if (cancellationCodes(err)[1] === "ConditionalCheckFailed") return json(409, { error: ORG_INACTIVE_ERROR });
        return json(409, { error: CHANGED });
      }
      throw err;
    }
    return json(200, { eventId, status: "published", changed: true, updatedAt: now });
  }

  // BACK TO DRAFT
  // First, any ticket item at all, even a cancelled one, blocks it. A consistent read of one item is enough.
  const anyTicket = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :t)",
      ExpressionAttributeValues: { ":pk": eventPk(eventId), ":t": TICKET_PREFIX },
      Limit: 1,
      ConsistentRead: true,
    })
  );
  if ((anyTicket.Items?.length ?? 0) > 0) return json(409, { error: TICKETS_EXIST });

  // Then one transaction. Item 0 flips the event, the items after it check that each tier has nothing taken, and the last
  // one is the activity log entry.
  // A ticket claim at this moment either commits first, so a tier check fails, or finds the event no longer published.
  const tierIds: string[] = (stored.tierSummary ?? []).map((t: { tierId: string }) => t.tierId);
  const items: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
    {
      Update: {
        TableName: TABLE,
        Key: eventMetaKey(eventId),
        UpdateExpression: "SET #status = :draft, #u = :now REMOVE GSI2PK, GSI2SK",
        ConditionExpression: "#status = :published",
        ExpressionAttributeNames: { "#status": "status", "#u": "updatedAt" },
        ExpressionAttributeValues: { ":draft": "draft", ":published": "published", ":now": now },
      },
    },
    ...tierIds.map((tierId) => ({
      ConditionCheck: {
        TableName: TABLE,
        Key: tierKey(eventId, tierId),
        ConditionExpression: "taken = :zero",
        ExpressionAttributeValues: { ":zero": 0 },
      },
    })),
    log,
  ];

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: items }));
  } catch (err) {
    if (isTransactionCanceled(err)) {
      const codes = cancellationCodes(err); // same order as the items above
      if (codes[0] === "ConditionalCheckFailed") return json(409, { error: CHANGED });
      if (codes.slice(1, -1).includes("ConditionalCheckFailed")) return json(409, { error: TICKETS_EXIST });
      return json(409, { error: CHANGED }); // for example another transaction touched the same item at that instant
    }
    throw err;
  }
  return json(200, { eventId, status: "draft", changed: true, updatedAt: now });
};
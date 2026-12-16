import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { CHANGED, eventTierUpdate, loadDraftEvent } from "../lib/events/draft-event";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { tierKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";

// Deletes one tier of a DRAFT event. An event keeps at least one tier. Needs events.manage in the event's org.
// One transaction deletes the tier item and updates the event item, its tierSummary and updatedAt, as an optimistic lock.
// No body, so this handler has no Zod.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, eventId, tierId } = event.pathParameters ?? {};
  if (!orgId || !eventId || !tierId) return json(400, { error: "orgId, eventId and tierId are required" });

  const access = await requireOrgAccess(orgId, callerId, "events.manage");
  if (!access.ok) return access.response;

  const loaded = await loadDraftEvent(orgId, eventId);
  if (!loaded.ok) return loaded.response;
  const { draft } = loaded;

  if (!draft.tiers.some((t) => t.tierId === tierId)) return json(404, { error: "Tier not found" });
  if (draft.tiers.length <= 1) return json(409, { error: "An event needs at least one tier" });

  const now = new Date().toISOString();
  const remaining = draft.tiers.filter((t) => t.tierId !== tierId);

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          { Delete: { TableName: TABLE, Key: tierKey(eventId, tierId), ConditionExpression: "attribute_exists(PK)" } },
          eventTierUpdate(draft, remaining, now),
          logItem({
            orgId,
            action: "tier.deleted",
            actor: orgActor(callerId, access.access),
            now,
            target: { eventId, tierId, name: draft.tiers.find((t) => t.tierId === tierId)!.name },
            details: { event: draft.title },
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: CHANGED });
    throw err;
  }

  return json(200, { eventId, tierId, deleted: true, tierCount: remaining.length, updatedAt: now });
};
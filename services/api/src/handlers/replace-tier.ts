import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { allFieldChanges, logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { CHANGED, eventTierUpdate, loadDraftEvent, tierUpdate } from "../lib/events/draft-event";
import { tierSummary } from "../lib/events/event-model";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { tierKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { checkTierPrices, nameTaken } from "../lib/events/tier-rules";
import { tierBodySchema } from "../lib/events/tier-schemas";
import { parseBody } from "../lib/core/validate";

// Replaces one tier of a DRAFT event: name, capacity, prices and early bird. The whole body replaces the old values, so an
// absent price field or earlyBird is removed. Needs events.manage in the event's org.
// A draft never has taken tickets, because unpublishing needs taken to be 0, so the capacity may change freely.
// The tier item and the event item, its tierSummary and updatedAt as an optimistic lock, change in ONE transaction.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, eventId, tierId } = event.pathParameters ?? {};
  if (!orgId || !eventId || !tierId) return json(400, { error: "orgId, eventId and tierId are required" });

  const access = await requireOrgAccess(orgId, callerId, "events.manage");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, tierBodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const tier = parsed.data;

  const loaded = await loadDraftEvent(orgId, eventId);
  if (!loaded.ok) return loaded.response;
  const { draft } = loaded;

  if (!draft.tiers.some((t) => t.tierId === tierId)) return json(404, { error: "Tier not found" });

  const problem = checkTierPrices(draft.visibility, draft.startsAt, tier);
  if (problem) return json(400, { error: problem });
  // The tier may keep its own name, for example when only the price changes.
  if (nameTaken(draft.tiers, tier.name, tierId)) return json(409, { error: "Another tier of this event already has this name" });

  // The tier as stored, for the activity log (its capacity is not in the event's summary copy).
  const stored = await ddb.send(new GetCommand({ TableName: TABLE, Key: tierKey(eventId, tierId), ConsistentRead: true }));
  const { tierId: _id, ...shown } = draft.tiers.find((t) => t.tierId === tierId)!;
  const before = { ...shown, capacity: stored.Item?.capacity };

  const now = new Date().toISOString();
  const { name, capacity, ...prices } = tier;
  const summary = draft.tiers.map((t) => (t.tierId === tierId ? tierSummary(tierId, tier) : t));

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          tierUpdate(eventId, tierId, prices, now, { name, capacity }),
          eventTierUpdate(draft, summary, now),
          logItem({
            orgId,
            action: "tier.replaced",
            actor: orgActor(callerId, access.access),
            now,
            target: { eventId, tierId, name },
            changes: allFieldChanges(before, tier),
            details: { event: draft.title },
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: CHANGED });
    throw err;
  }

  return json(200, { eventId, tierId, name, capacity, updatedAt: now });
};
import { randomUUID } from "node:crypto";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, logValue, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { CHANGED, eventTierUpdate, loadDraftEvent } from "../lib/events/draft-event";
import { tierSummary } from "../lib/events/event-model";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { tierKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { checkTierPrices, MAX_TIERS, nameTaken } from "../lib/events/tier-rules";
import { tierBodySchema } from "../lib/events/tier-schemas";
import { parseBody } from "../lib/core/validate";

// Adds a tier to a DRAFT event. Needs events.manage in the event's org.
// One transaction writes the new tier item and the event item, with its tierSummary copy and updatedAt. The event write
// holds only while the event is still the draft that was read, so a concurrent edit, publish, delete or tier change gives 409.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, eventId } = event.pathParameters ?? {};
  if (!orgId || !eventId) return json(400, { error: "orgId and eventId are required" });

  const access = await requireOrgAccess(orgId, callerId, "events.manage");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, tierBodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const tier = parsed.data;

  const loaded = await loadDraftEvent(orgId, eventId);
  if (!loaded.ok) return loaded.response;
  const { draft } = loaded;

  // The price fields must match the event's visibility (it is stored, not part of this request).
  const problem = checkTierPrices(draft.visibility, draft.startsAt, tier);
  if (problem) return json(400, { error: problem });

  if (draft.tiers.length >= MAX_TIERS) return json(409, { error: `An event can have at most ${MAX_TIERS} tiers` });
  if (nameTaken(draft.tiers, tier.name)) return json(409, { error: "Another tier of this event already has this name" });

  const tierId = randomUUID();
  const now = new Date().toISOString();

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: TABLE,
              Item: { ...tierKey(eventId, tierId), tierId, eventId, ...tier, taken: 0, sold: 0, createdAt: now, updatedAt: now },
              ConditionExpression: "attribute_not_exists(PK)",
            },
          },
          eventTierUpdate(draft, [...draft.tiers, tierSummary(tierId, tier)], now),
          logItem({
            orgId,
            action: "tier.added",
            actor: orgActor(callerId, access.access),
            now,
            target: { eventId, tierId, name: tier.name },
            details: { event: draft.title, ...Object.fromEntries(Object.entries(tier).map(([k, v]) => [k, logValue(v)])) },
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: CHANGED });
    throw err;
  }

  return json(201, {
    eventId,
    tierId,
    name: tier.name,
    capacity: tier.capacity,
    tierCount: draft.tiers.length + 1,
    updatedAt: now,
  });
};
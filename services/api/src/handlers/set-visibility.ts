import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { allFieldChanges, logItem, namedFields, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled } from "../lib/core/db";
import { CHANGED, eventTierUpdate, loadDraftEvent, tierUpdate } from "../lib/events/draft-event";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { checkTierPrices, type TierSummaryItem } from "../lib/events/tier-rules";
import { setVisibilitySchema } from "../lib/events/tier-schemas";
import { parseBody } from "../lib/core/validate";

// Changes a DRAFT event's visibility together with the prices of EVERY tier, in ONE transaction of the event item and every
// tier item, at most 11 items. Needs events.manage in the event's org.
// The new visibility changes which price fields each tier needs, so the body must list every tier exactly once.
// If a tier was added or removed after the event was read, the updatedAt condition on the event item fails with 409, so no
// tier is ever left with price fields that do not match the visibility. Sending the current visibility is allowed and
// simply prices the tiers again.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, eventId } = event.pathParameters ?? {};
  if (!orgId || !eventId) return json(400, { error: "orgId and eventId are required" });

  const access = await requireOrgAccess(orgId, callerId, "events.manage");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, setVisibilitySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { visibility, tiers: sent } = parsed.data;

  const loaded = await loadDraftEvent(orgId, eventId);
  if (!loaded.ok) return loaded.response;
  const { draft } = loaded;

  // The request must cover every stored tier exactly once.
  const ids = sent.map((t) => t.tierId);
  if (new Set(ids).size !== ids.length) return json(400, { error: "tiers: each tier may appear only once" });
  const unknown = ids.find((id) => !draft.tiers.some((t) => t.tierId === id));
  if (unknown) return json(400, { error: `tiers: unknown tierId ${unknown}` });
  const missing = draft.tiers.find((t) => !ids.includes(t.tierId));
  if (missing) return json(400, { error: `tiers: the prices of tier "${missing.name}" are missing; send every tier` });

  for (let i = 0; i < sent.length; i++) {
    const { tierId: _tierId, ...prices } = sent[i];
    const problem = checkTierPrices(visibility, draft.startsAt, prices, `tiers.${i}.`);
    if (problem) return json(400, { error: problem });
  }

  const now = new Date().toISOString();
  // New summary in the stored order: same tierId and name, new prices.
  const summary: TierSummaryItem[] = draft.tiers.map((old) => {
    const { tierId, ...prices } = sent.find((t) => t.tierId === old.tierId)!;
    return { tierId, name: old.name, ...prices };
  });

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          eventTierUpdate(draft, summary, now, visibility),
          ...summary.map((t) => {
            const { tierId, name: _name, ...prices } = t;
            return tierUpdate(eventId, tierId, prices, now);
          }),
          // The activity log: the visibility and every tier price, before and after ("General.memberPriceCents").
          logItem({
            orgId,
            action: "event.prices_set",
            actor: orgActor(callerId, access.access),
            now,
            target: { eventId, name: draft.title },
            changes: allFieldChanges({ visibility: draft.visibility, ...namedFields(draft.tiers) }, { visibility, ...namedFields(summary) }),
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: CHANGED });
    throw err;
  }

  return json(200, { eventId, visibility, tiers: summary, updatedAt: now });
};
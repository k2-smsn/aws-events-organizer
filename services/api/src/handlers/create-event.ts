import { randomUUID } from "node:crypto";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, logValue, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { tierSummary } from "../lib/events/event-model";
import { createEventSchema } from "../lib/events/events";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventGsi1, eventGsi2, eventMetaKey, tierKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { parseBody } from "../lib/core/validate";

// An org member with the events.manage permission (or the Director) creates an event with its ticket tiers.
// Event and tiers are written in ONE transaction, so an event can never exist without its tiers.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  // Permission check: the caller's role in THIS org must include events.manage (the admin group gets nothing here).
  const access = await requireOrgAccess(orgId, callerId, "events.manage");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, createEventSchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const data = parsed.data;

  const eventId = randomUUID();
  const now = new Date().toISOString();
  const tiers = data.tiers.map((t) => ({ tierId: randomUUID(), ...t }));

  // Event item. GSI1 lists it under the org; GSI2 (the public list) only gets published events.
  const eventItem = {
    ...eventMetaKey(eventId),
    ...eventGsi1(orgId, data.startsAt),
    ...(data.status === "published" ? eventGsi2(data.startsAt) : {}),
    eventId,
    orgId,
    title: data.title,
    description: data.description,
    location: data.location,
    startsAt: data.startsAt,
    endsAt: data.endsAt,
    visibility: data.visibility,
    status: data.status,
    refundPolicy: data.refundPolicy,
    soldOut: false, // set only when every tier is full of confirmed tickets
    tierSummary: tiers.map((t) => tierSummary(t.tierId, t)), // price copy so the event list needs no tier reads
    createdBy: callerId,
    createdAt: now,
    updatedAt: now,
  };

  // Tier items. taken counts confirmed tickets and active holds, for the check whether there is room.
  // sold counts confirmed tickets only, for the sold out flag and reports.
  const tierItems = tiers.map((t) => ({
    ...tierKey(eventId, t.tierId),
    ...t,
    eventId,
    taken: 0,
    sold: 0,
    createdAt: now,
    updatedAt: now,
  }));

  await ddb.send(
    new TransactWriteCommand({
      TransactItems: [
        ...[eventItem, ...tierItems].map((Item) => ({
          Put: { TableName: TABLE, Item, ConditionExpression: "attribute_not_exists(PK)" },
        })),
        // The activity log: who created the event, as what (status, start, visibility, tiers).
        logItem({
          orgId,
          action: "event.created",
          actor: orgActor(callerId, access.access),
          now,
          target: { eventId, name: data.title },
          details: {
            status: data.status,
            startsAt: data.startsAt,
            endsAt: data.endsAt,
            location: data.location,
            visibility: data.visibility,
            tiers: logValue(tiers.map((t) => `${t.name} (${t.capacity})`)),
          },
        }),
      ],
    })
  );

  return json(201, {
    eventId,
    status: data.status,
    tiers: tiers.map((t) => ({ tierId: t.tierId, name: t.name, capacity: t.capacity })),
  });
};
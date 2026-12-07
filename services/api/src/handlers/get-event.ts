import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { canOpenEvent } from "../lib/events/event-access";
import { getViewer } from "../lib/events/event-view";
import { json } from "../lib/core/http";
import { mediaUrl } from "../lib/images/media-url";
import { toMyTicket } from "../lib/tickets/my-ticket";
import { eventMetaKey, eventPk, holdPk, orgMetaKey, recallJobKey, ticketKey, TIER_PREFIX } from "../lib/core/keys";
import { availableTickets, effectivePrice } from "../lib/events/pricing";
import type { TierSummaryItem } from "../lib/events/tier-rules";

type Item = Record<string, unknown>;

// GET /events/{eventId}: one event with its tiers, availability and the price THIS viewer pays.
// Event managers (events.manage in the organizing org) may open any status. Everyone else gets 404 for drafts,
// members-only events they are not an active member of, and recalled events they hold no ticket for (404, not 403,
// so the response does not reveal that the event exists). Ticket holders (any ticket status) can open a recalled event.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const eventId = event.pathParameters?.eventId;
  if (!eventId) return json(400, { error: "eventId is required" });

  const now = new Date().toISOString();
  const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }));
  const ev = found.Item;
  if (!ev) return json(404, { error: "Event not found" });

  const orgId = ev.orgId as string;
  const visibility = ev.visibility as "public" | "members" | "both";
  // The viewer's membership and the viewer's own ticket record, read at the same time. The ticket read is
  // consistent: a ticket claimed a moment ago must show. It decides who may open a recalled event AND fills myTicket.
  const [viewer, own] = await Promise.all([
    getViewer(orgId, userId, now),
    ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, userId), ConsistentRead: true })),
  ]);
  const hasTicket = own.Item !== undefined;
  // For managers of a recalled event: where the processing of its tickets stands (null: no job item, e.g. a hand-made recall).
  let recallJob: { status: unknown; processedAt?: unknown; counts?: unknown } | null = null;
  if (viewer.canManage && ev.status === "recalled") {
    const job = (await ddb.send(new GetCommand({ TableName: TABLE, Key: recallJobKey(eventId), ConsistentRead: true }))).Item;
    if (job) recallJob = { status: job.status, ...(job.processedAt !== undefined && { processedAt: job.processedAt }), ...(job.counts !== undefined && { counts: job.counts }) };
  }
  if (!canOpenEvent({ status: ev.status, visibility, canManage: viewer.canManage, isMember: viewer.isMember, hasTicket })) {
    return json(404, { error: "Event not found" });
  }

  const [tierResult, org] = await Promise.all([
    ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": eventPk(eventId), ":prefix": TIER_PREFIX },
        ConsistentRead: true,
      })
    ),
    ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId) })),
  ]);
  const tierItems = (tierResult.Items ?? []) as Item[];

  // Exact availability: only when some tier looks full (taken >= capacity) can expired holds matter,
  // so only then one query on the sparse GSI3 lists this event's expired holds (counted per tier).
  const expiredByTier = new Map<string, number>();
  if (tierItems.some((t) => (t.taken as number) >= (t.capacity as number))) {
    let key: Record<string, unknown> | undefined;
    do {
      const holds = await ddb.send(
        new QueryCommand({
          TableName: TABLE,
          IndexName: "GSI3",
          KeyConditionExpression: "GSI3PK = :pk AND GSI3SK < :now",
          ExpressionAttributeValues: { ":pk": holdPk(eventId), ":now": now },
          ProjectionExpression: "tierId",
          ExclusiveStartKey: key,
        })
      );
      for (const h of holds.Items ?? []) {
        const tierId = h.tierId as string;
        expiredByTier.set(tierId, (expiredByTier.get(tierId) ?? 0) + 1);
      }
      key = holds.LastEvaluatedKey;
    } while (key);
  }

  // Tiers in the order stored on the event (the order the organizer made them in).
  const order = ((ev.tierSummary ?? []) as TierSummaryItem[]).map((t) => t.tierId);
  const rank = (t: Item) => {
    const i = order.indexOf(t.tierId as string);
    return i === -1 ? order.length : i;
  };
  const tiers = [...tierItems].sort((a, b) => rank(a) - rank(b)).map((t) => {
    const capacity = t.capacity as number;
    const taken = t.taken as number;
    const sold = t.sold as number;
    const prices = {
      ...(t.memberPriceCents !== undefined && { memberPriceCents: t.memberPriceCents as number }),
      ...(t.nonMemberPriceCents !== undefined && { nonMemberPriceCents: t.nonMemberPriceCents as number }),
      ...(t.earlyBird !== undefined && { earlyBird: t.earlyBird as { until: string } }),
    };
    const price = effectivePrice(visibility, viewer.isMember, prices, now);
    return {
      tierId: t.tierId as string,
      name: t.name as string,
      capacity,
      available: availableTickets(capacity, taken, expiredByTier.get(t.tierId as string) ?? 0),
      soldOut: sold >= capacity,
      priceCents: price?.priceCents ?? null,
      regularPriceCents: price?.regularPriceCents ?? null,
      earlyBirdActive: price?.earlyBirdActive ?? false,
      earlyBirdUntil: price?.earlyBirdActive ? (prices.earlyBird?.until ?? null) : null,
      // Managers also see the raw counters and the stored price definitions (to fill the tier edit forms).
      ...(viewer.canManage && { taken, sold, prices }),
    };
  });

  return json(200, {
    eventId,
    orgId,
    orgName: (org.Item?.name as string | undefined) ?? null,
    title: ev.title,
    description: ev.description,
    location: ev.location,
    startsAt: ev.startsAt,
    endsAt: ev.endsAt,
    visibility,
    status: ev.status,
    refundPolicy: ev.refundPolicy,
    soldOut: ev.soldOut === true,
    coverUrl: mediaUrl(ev.coverKey),
    canManage: viewer.canManage,
    // The viewer's own ticket for this event (null if none or an expired hold): the page decides which buttons to show.
    myTicket: toMyTicket(own.Item, ev, now),
    createdAt: ev.createdAt,
    updatedAt: ev.updatedAt,
    // A recalled event says when and why; who recalled it is for managers only.
    ...(ev.status === "recalled" && { recalledAt: ev.recalledAt, recallReason: ev.recallReason }),
    ...(ev.status === "recalled" && viewer.canManage && { recalledBy: ev.recalledBy, recallJob }),
    tiers,
  });
};
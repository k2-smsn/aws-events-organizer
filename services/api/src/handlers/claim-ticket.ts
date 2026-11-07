import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { eventMetaKey, memberKey, tierKey } from "../lib/keys";
import { isActiveMember } from "../lib/membership";
import { effectivePrice } from "../lib/pricing";
import { claimItems, refreshSoldOut } from "../lib/ticket-claim";
import { claimFailure, parseClaimBody } from "../lib/ticket-rules";

// A transaction that fails only because another one touches the same item at that instant is retried.
const MAX_ATTEMPTS = 8;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// POST /events/{eventId}/tickets {tierId}: claim a FREE ticket. Any signed-in user who can see the event may
// claim; one ticket per student per event (a cancelled or refunded ticket can be claimed again).
// Paid tickets need checkout (Step 8): until then a tier that costs money is refused.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const eventId = event.pathParameters?.eventId;
  if (!eventId) return json(400, { error: "eventId is required" });

  const parsed = parseClaimBody(event.body);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { tierId } = parsed;

  const now = new Date().toISOString();

  // Consistent reads: the checks below decide who may buy what, so they must see the latest data.
  const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }));
  const ev = found.Item;
  if (!ev || ev.status === "draft") return json(404, { error: "Event not found" });

  const orgId = ev.orgId as string;
  const visibility = ev.visibility as "public" | "members" | "both";
  // Only member-only and mixed events depend on membership (access and price).
  let isMember = false;
  if (visibility !== "public") {
    const member = await ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true }));
    isMember = isActiveMember(member.Item, now);
  }
  // Same rule as the detail view: a members-only event does not exist for non-members.
  if (visibility === "members" && !isMember) return json(404, { error: "Event not found" });

  if (ev.status === "recalled") return json(409, { error: "This event was recalled and is no longer on sale" });
  if ((ev.startsAt as string) <= now) return json(409, { error: "This event has already started; tickets are no longer on sale" });

  const tierFound = await ddb.send(new GetCommand({ TableName: TABLE, Key: tierKey(eventId, tierId), ConsistentRead: true }));
  const tier = tierFound.Item;
  if (!tier) return json(404, { error: "Tier not found" });

  // The price is computed here, never taken from the client.
  const price = effectivePrice(
    visibility,
    isMember,
    {
      ...(tier.memberPriceCents !== undefined && { memberPriceCents: tier.memberPriceCents as number }),
      ...(tier.nonMemberPriceCents !== undefined && { nonMemberPriceCents: tier.nonMemberPriceCents as number }),
      ...(tier.earlyBird !== undefined && { earlyBird: tier.earlyBird as { until: string } }),
    },
    now
  );
  if (!price) return json(404, { error: "Tier not found" });
  if (price.priceCents > 0) return json(409, { error: "This ticket is not free. Paid tickets need checkout, which is not available yet." });

  const items = claimItems({ eventId, orgId, userId, tierId, startsAt: ev.startsAt as string, pricePaidCents: price.priceCents, now });

  for (let attempt = 1; ; attempt++) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      break;
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      switch (claimFailure(cancellationCodes(err))) {
        case "event":
          return json(409, { error: "This event is no longer on sale" });
        case "ticket":
          return json(409, { error: "You already have a ticket for this event" });
        case "tier":
          // Piece 7 adds here: release expired holds of this tier and retry once before giving up.
          return json(409, { error: "This tier is sold out" });
        case "conflict":
          if (attempt >= MAX_ATTEMPTS) return json(503, { error: "Many people are buying this event right now. Please try again." });
          await sleep(20 * attempt + Math.random() * 40);
      }
    }
  }

  // The ticket is committed. The sold-out badge is best effort: a failure here must not fail the claim.
  if (ev.soldOut !== true) {
    try {
      await refreshSoldOut(eventId);
    } catch (err) {
      console.error("refreshSoldOut failed", err);
    }
  }

  return json(201, { eventId, tierId, status: "confirmed", pricePaidCents: price.priceCents, createdAt: now });
};
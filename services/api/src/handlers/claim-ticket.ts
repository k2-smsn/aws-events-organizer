import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { ACCOUNT_DELETED, notDeletedCheck } from "../lib/account/account-guard";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import type { RefundPolicy } from "../lib/events/event-model";
import { releaseExpiredHolds, releaseHold } from "../lib/tickets/hold-release";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey, memberKey, orgMetaKey, ticketKey, tierKey } from "../lib/core/keys";
import { isActiveMember } from "../lib/membership/membership";
import { effectivePrice } from "../lib/events/pricing";
import { syncSoldOut } from "../lib/events/sold-out";
import { claimItems } from "../lib/tickets/ticket-claim";
import { claimFailure, holdWindow, parseClaimBody, refundableUntil } from "../lib/tickets/ticket-rules";

// A transaction that fails only because another one touches the same item at that instant is retried.
// The same budget covers the retries that follow a release of expired holds.
const MAX_ATTEMPTS = 8;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Body of a held-ticket response (new hold, or the student's existing live hold).
const holdBody = (eventId: string, tierId: string, priceCents: number, holdExpiresAt: string) => ({
  eventId,
  tierId,
  status: "held",
  priceCents,
  holdExpiresAt,
});

// The claim was refused because the student already has a ticket record for this event. What that means:
// Confirmed or refund_pending gives 409, because they already have a ticket.
// A live hold on the same PAID tier gives 200 with that hold unchanged, so a double click returns the same hold.
// Any other live hold gives 409, because they already have a pending ticket.
// An EXPIRED hold is released, deleted with its place given back, and null means try the claim again. Writing a new hold
// over it without releasing it would leave its place counted in taken forever.
// A record that is gone, cancelled or refunded gives null, try the claim again, because it changed since the transaction ran.
const handleExistingTicket = async (eventId: string, userId: string, tierId: string, isPaid: boolean, now: string) => {
  const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, userId), ConsistentRead: true }));
  const own = found.Item;
  if (!own || own.status === "cancelled" || own.status === "refunded") return null;
  if (own.status !== "held") return json(409, { error: "You already have a ticket for this event" });

  const expiresAt = own.holdExpiresAt as string;
  if (expiresAt > now) {
    if (isPaid && own.tierId === tierId) return json(200, holdBody(eventId, tierId, own.pricePaidCents as number, expiresAt));
    return json(409, { error: "You already have a pending ticket for this event" });
  }
  await releaseHold(eventId, { userId, tierId: own.tierId as string, holdExpiresAt: expiresAt });
  return null;
};

// POST /events/{eventId}/tickets with a tierId: claim a ticket. Any signed-in user who can see the event may claim, one
// ticket per student per event. A cancelled or refunded ticket can be claimed again.
// A FREE tier confirms the ticket at once, 201 with status confirmed.
// A PAID tier gives a HELD ticket that reserves one place for 15 minutes, 201 with status held. The payment turns it into a
// confirmed ticket. If nobody pays, the next buyer of a full tier releases it, the lazy release.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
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
  // Only member-only and mixed events depend on membership (access and price). Whether a member counts depends on the org's
  // fee and term as well, so the org is read too.
  let isMember = false;
  if (visibility !== "public") {
    const [member, org] = await Promise.all([
      ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })),
      ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true })),
    ]);
    isMember = isActiveMember(member.Item, org.Item, now);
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

  // A paid ticket is held, not confirmed: its expiry, TTL and refund deadline are fixed now.
  const isPaid = price.priceCents > 0;
  const hold = isPaid
    ? { ...holdWindow(now), refundableUntil: refundableUntil(ev.refundPolicy as RefundPolicy | undefined, ev.startsAt as string) }
    : undefined;

  const claim = claimItems({
    eventId,
    orgId,
    userId,
    tierId,
    startsAt: ev.startsAt as string,
    endsAt: ev.endsAt as string,
    eventTitle: ev.title as string,
    pricePaidCents: price.priceCents,
    now,
    ...(hold && { hold }),
  });
  // The LAST item: a deleted account whose old token still works gets no ticket.
  const items = [...claim, notDeletedCheck(userId)];

  let released = false; // expired holds are released at most once per request
  for (let attempt = 1; ; attempt++) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      break;
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      const codes = cancellationCodes(err);
      if (codes[items.length - 1] === "ConditionalCheckFailed") return json(403, { error: ACCOUNT_DELETED });
      const failure = claimFailure(codes);
      if (failure === "event") return json(409, { error: "This event is no longer on sale" });

      if (failure === "ticket") {
        const answer = await handleExistingTicket(eventId, userId, tierId, isPaid, now);
        if (answer) return answer;
      } else if (failure === "tier") {
        // Full as far as the counters know, but some of the "taken" slots may be expired holds nobody paid for.
        // Release them (once), then try again; if there were none, the tier really is sold out.
        if (released) return json(409, { error: "This tier is sold out" });
        released = true;
        const result = await releaseExpiredHolds(eventId, tierId, now);
        if (result.found === 0) return json(409, { error: "This tier is sold out" });
      }

      if (attempt >= MAX_ATTEMPTS) return json(503, { error: "Many people are buying this event right now. Please try again." });
      if (failure === "conflict") await sleep(20 * attempt + Math.random() * 40);
    }
  }

  // A hold changes no "sold" counter, so the sold-out flag cannot change: nothing more to do.
  if (hold) return json(201, holdBody(eventId, tierId, price.priceCents, hold.expiresAt));

  // The free ticket is committed. The sold out badge is best effort, so a failure here must not fail the claim.
  // The flag was false when the event was read, so the sync writes only if this claim filled the last tier.
  if (ev.soldOut !== true) {
    try {
      await syncSoldOut(eventId, false);
    } catch (err) {
      console.error("syncSoldOut failed", err);
    }
  }

  return json(201, { eventId, tierId, status: "confirmed", pricePaidCents: price.priceCents, createdAt: now });
};
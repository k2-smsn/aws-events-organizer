// Pure price and availability rules for the event views, no Zod and AWS.
import type { Visibility } from "./event-model";
import type { TierPrices } from "./tier-rules";

export type PriceView = {
  priceCents: number; // what this viewer pays right now
  regularPriceCents: number; // the price without the early bird (equals priceCents when no early bird applies)
  earlyBirdActive: boolean;
};

// The price one viewer pays for one tier, or null if this viewer cannot buy it.
//   public  -> everyone pays the non-member price
//   members -> only members can buy, at the member price
//   both    -> members pay the member price, everyone else the non-member price
// An early bird applies while now is before its deadline and uses the same audience field.
// `now` and the deadline are ISO UTC strings, so plain text comparison is time comparison.
export const effectivePrice = (
  visibility: Visibility,
  isMember: boolean,
  tier: TierPrices,
  now: string
): PriceView | null => {
  if (visibility === "members" && !isMember) return null;
  const field = visibility !== "public" && isMember ? "memberPriceCents" : "nonMemberPriceCents";
  const regular = tier[field];
  if (regular === undefined) return null;
  const early = tier.earlyBird?.[field];
  const earlyBirdActive = tier.earlyBird !== undefined && early !== undefined && now < tier.earlyBird.until;
  return { priceCents: earlyBirdActive ? early : regular, regularPriceCents: regular, earlyBirdActive };
};

// The "from" price of an event card: the cheapest tier this viewer can buy, and whether any early bird is active.
export const lowestPrice = (
  visibility: Visibility,
  isMember: boolean,
  tiers: readonly TierPrices[],
  now: string
): { fromPriceCents: number; earlyBirdActive: boolean } | null => {
  const views = tiers
    .map((t) => effectivePrice(visibility, isMember, t, now))
    .filter((v): v is PriceView => v !== null);
  if (views.length === 0) return null;
  return {
    fromPriceCents: Math.min(...views.map((v) => v.priceCents)),
    earlyBirdActive: views.some((v) => v.earlyBirdActive),
  };
};

// Tickets still available in a tier. taken = confirmed tickets + active holds, so while taken < capacity
// the answer is simply capacity - taken. Only when the tier looks full (taken >= capacity) can expired
// holds that nobody has released yet make room, so only then are they added back.
export const availableTickets = (capacity: number, taken: number, expiredHolds: number): number =>
  taken >= capacity ? Math.min(capacity, Math.max(0, capacity - taken + expiredHolds)) : capacity - taken;
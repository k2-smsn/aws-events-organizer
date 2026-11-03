// Event vocabulary and small pure helpers. Zod-free on purpose: list/view handlers can import this
// without pulling Zod into their bundles (the validation schemas live in events.ts).

export const VISIBILITIES = ["public", "members", "both"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

// draft: only the org's event managers see it. published: listed. cancelled: kept for ticket holders.
export const EVENT_STATUSES = ["draft", "published", "cancelled"] as const;
export type EventStatus = (typeof EVENT_STATUSES)[number];

export type RefundPolicy = { type: "none" } | { type: "until-days-before"; days: number };

// Prices are whole centavos (PHP). 0 means free.
export type EarlyBird = { until: string; memberPriceCents?: number; nonMemberPriceCents?: number };

export type TierInput = {
  name: string;
  capacity: number;
  memberPriceCents?: number;
  nonMemberPriceCents?: number;
  earlyBird?: EarlyBird;
};

// Which price fields a tier must have for an event's visibility:
//   public  -> everyone pays the non-member price (members get no discount)
//   members -> only members can buy, at the member price
//   both    -> everyone can buy; members pay the member price
export const pricesFor = (visibility: Visibility) => ({
  member: visibility !== "public",
  nonMember: visibility !== "members",
});

// The copy of a tier stored on the event item, so the event list can show prices
// without reading any tier item. Capacity and counters stay only on the tier item.
export const tierSummary = (tierId: string, tier: TierInput) => {
  const { capacity: _capacity, ...display } = tier;
  return { tierId, ...display };
};
// Pure (Zod-free, AWS-free) rules for editing the tiers of a draft event.
// Used by add-tier, replace-tier, delete-tier and set-visibility.
import { pricesFor, type EarlyBird, type Visibility } from "./event-model";
import { normalizeName } from "../core/keys";

// An event may have at most this many tiers (create-event enforces the same number in its schema).
export const MAX_TIERS = 10;

// The price part of a tier (also what a visibility change sends for every tier).
export type TierPrices = { memberPriceCents?: number; nonMemberPriceCents?: number; earlyBird?: EarlyBird };

// One entry of the tierSummary copy stored on the event item.
export type TierSummaryItem = TierPrices & { tierId: string; name: string };

// Checks a tier's prices against the event's visibility and start time. Returns an error of a path and a message for a
// 400 response, with the path prefixed by `prefix`, such as tiers.1., or null when everything is fine.
// Exactly the price fields the visibility uses, in the tier and in its early bird.
// The early bird deadline is before the event starts.
// An early bird price is strictly lower than the regular price.
export const checkTierPrices = (
  visibility: Visibility,
  startsAt: string,
  tier: TierPrices,
  prefix = ""
): string | null => {
  const need = pricesFor(visibility);
  const rule = `when visibility is '${visibility}'`;

  const priceProblem = (p: { memberPriceCents?: number; nonMemberPriceCents?: number }, at: string): string | null => {
    if (need.member && p.memberPriceCents === undefined) return `${at}memberPriceCents: is required ${rule}`;
    if (!need.member && p.memberPriceCents !== undefined) return `${at}memberPriceCents: is not used ${rule}`;
    if (need.nonMember && p.nonMemberPriceCents === undefined) return `${at}nonMemberPriceCents: is required ${rule}`;
    if (!need.nonMember && p.nonMemberPriceCents !== undefined) return `${at}nonMemberPriceCents: is not used ${rule}`;
    return null;
  };

  const own = priceProblem(tier, prefix);
  if (own) return own;

  const eb = tier.earlyBird;
  if (!eb) return null;
  const at = `${prefix}earlyBird.`;
  const early = priceProblem(eb, at);
  if (early) return early;
  if (eb.until >= startsAt) return `${at}until: must be before the event starts`;
  if (eb.memberPriceCents !== undefined && tier.memberPriceCents !== undefined && eb.memberPriceCents >= tier.memberPriceCents)
    return `${at}memberPriceCents: must be lower than the regular price`;
  if (
    eb.nonMemberPriceCents !== undefined &&
    tier.nonMemberPriceCents !== undefined &&
    eb.nonMemberPriceCents >= tier.nonMemberPriceCents
  )
    return `${at}nonMemberPriceCents: must be lower than the regular price`;
  return null;
};

// True if another tier already uses this name (case- and spacing-insensitive).
// exceptTierId lets a tier keep its own name when it is edited.
export const nameTaken = (
  tiers: readonly { tierId: string; name: string }[],
  name: string,
  exceptTierId?: string
): boolean => tiers.some((t) => t.tierId !== exceptTierId && normalizeName(t.name) === normalizeName(name));
import type { EventDetail, RefundPolicy, TierPrices, Visibility } from "../api/types";
import type { ConfirmText } from "./format";
import { parsePesos, pesosInput } from "./money";
import { fromPhInput, toPhInput } from "./ph-time";

// ---- The event editor's forms ----
// The same limits as the API (services/api/src/lib/events.ts), so most mistakes are caught before sending. The API still
// decides (for example that an early bird ends before the event starts).

type Result<T> = { ok: true; value: T } | { ok: false; error: string };
const ok = <T,>(value: T): Result<T> => ({ ok: true, value });
const fail = <T,>(error: string): Result<T> => ({ ok: false, error });

// A paid price must be payable online (PayMongo's minimum): free (0) or at least PHP 20.00.
export const MIN_PAID_CENTS = 2000;
export const MAX_TIERS = 10;

export const VISIBILITY_OPTIONS: { value: Visibility; label: string }[] = [
  { value: "public", label: "Open to everyone (one price)" },
  { value: "both", label: "Open to everyone, member prices for members" },
  { value: "members", label: "Members only" },
];

// Which prices a tier needs: members pay the member price unless the event is public; non-members can buy unless members-only.
export const pricesNeeded = (v: Visibility): { member: boolean; nonMember: boolean } => ({ member: v !== "public", nonMember: v !== "members" });

// ---- Tier prices ----

export type PriceForm = { member: string; nonMember: string; earlyBird: boolean; ebUntil: string; ebMember: string; ebNonMember: string };
export type TierForm = PriceForm & { name: string; capacity: string };

const cents = (value: number | undefined): string => (value === undefined ? "" : pesosInput(value));

export const priceFormOf = (p: TierPrices | undefined): PriceForm => ({
  member: cents(p?.memberPriceCents),
  nonMember: cents(p?.nonMemberPriceCents),
  earlyBird: p?.earlyBird !== undefined,
  ebUntil: toPhInput(p?.earlyBird?.until ?? null),
  ebMember: cents(p?.earlyBird?.memberPriceCents),
  ebNonMember: cents(p?.earlyBird?.nonMemberPriceCents),
});

export const newTierForm = (name = ""): TierForm => ({ name, capacity: "", ...priceFormOf(undefined) });

const price = (text: string, label: string): Result<number> => {
  const value = parsePesos(text);
  if (value === null) return fail(`${label}: enter pesos, for example 150.00 (0 = free).`);
  if (value !== 0 && value < MIN_PAID_CENTS) return fail(`${label}: must be free (0) or at least PHP 20.00.`);
  return ok(value);
};

// The price fields the visibility needs (and no others), with an optional early bird that must be a real discount.
export const pricesBody = (f: PriceForm, v: Visibility, tierName: string): Result<TierPrices> => {
  const need = pricesNeeded(v);
  const label = (what: string) => `${tierName || "Tier"}, ${what}`;
  const out: TierPrices = {};
  if (need.member) {
    const r = price(f.member, label("member price"));
    if (!r.ok) return r;
    out.memberPriceCents = r.value;
  }
  if (need.nonMember) {
    const r = price(f.nonMember, label(need.member ? "non-member price" : "price"));
    if (!r.ok) return r;
    out.nonMemberPriceCents = r.value;
  }
  if (!f.earlyBird) return ok(out);

  const until = fromPhInput(f.ebUntil);
  if (!until) return fail(label("early bird ends: enter a date and time."));
  const eb: NonNullable<TierPrices["earlyBird"]> = { until };
  if (need.member) {
    const r = price(f.ebMember, label("early bird member price"));
    if (!r.ok) return r;
    if (r.value >= (out.memberPriceCents as number)) return fail(label("the early bird member price must be lower than the regular one."));
    eb.memberPriceCents = r.value;
  }
  if (need.nonMember) {
    const r = price(f.ebNonMember, label(need.member ? "early bird non-member price" : "early bird price"));
    if (!r.ok) return r;
    if (r.value >= (out.nonMemberPriceCents as number)) return fail(label("the early bird price must be lower than the regular one."));
    eb.nonMemberPriceCents = r.value;
  }
  return ok({ ...out, earlyBird: eb });
};

export type TierBody = TierPrices & { name: string; capacity: number };

// One tier as POST or PUT .../tiers sends it.
export const tierBody = (f: TierForm, v: Visibility): Result<TierBody> => {
  const name = f.name.trim();
  if (name.length < 1 || name.length > 60) return fail("Each tier needs a name of 1 to 60 characters.");
  const capacity = Number(f.capacity.trim());
  if (!/^\d+$/.test(f.capacity.trim()) || capacity < 1 || capacity > 100_000) return fail(`${name}: the capacity must be a whole number from 1 to 100000.`);
  const prices = pricesBody(f, v, name);
  if (!prices.ok) return prices;
  return ok({ name, capacity, ...prices.value });
};

// PUT .../visibility: the new visibility with the prices of EVERY tier.
export const visibilityBody = (
  v: Visibility,
  tiers: { tierId: string; name: string; form: PriceForm }[]
): Result<{ visibility: Visibility; tiers: (TierPrices & { tierId: string })[] }> => {
  const out: (TierPrices & { tierId: string })[] = [];
  for (const t of tiers) {
    const prices = pricesBody(t.form, v, t.name);
    if (!prices.ok) return prices;
    out.push({ tierId: t.tierId, ...prices.value });
  }
  return ok({ visibility: v, tiers: out });
};

// ---- Event details ----

export type DetailsForm = {
  title: string;
  description: string;
  location: string;
  startsAt: string; // datetime-local, Philippine time
  endsAt: string;
  refundType: RefundPolicy["type"];
  refundDays: string;
};

type DetailsSource = Pick<EventDetail, "title" | "description" | "location" | "startsAt" | "endsAt" | "refundPolicy">;

export const detailsFormOf = (e: DetailsSource | null): DetailsForm => ({
  title: e?.title ?? "",
  description: e?.description ?? "",
  location: e?.location ?? "",
  startsAt: toPhInput(e?.startsAt ?? null),
  endsAt: toPhInput(e?.endsAt ?? null),
  refundType: e?.refundPolicy?.type ?? "none",
  refundDays: e?.refundPolicy?.type === "until-days-before" ? String(e.refundPolicy.days) : "",
});

export type DetailsBody = { title: string; description: string; location: string; startsAt: string; endsAt: string; refundPolicy: RefundPolicy };

export const detailsBody = (f: DetailsForm): Result<DetailsBody> => {
  const title = f.title.trim();
  const location = f.location.trim();
  const description = f.description.trim();
  if (title.length < 2 || title.length > 120) return fail("The title must be 2 to 120 characters.");
  if (location.length < 2 || location.length > 200) return fail("The location must be 2 to 200 characters.");
  if (description.length > 2000) return fail("The description must be at most 2000 characters.");
  const startsAt = fromPhInput(f.startsAt);
  const endsAt = fromPhInput(f.endsAt);
  if (!startsAt || !endsAt) return fail("Enter a complete start and end date and time.");
  if (endsAt <= startsAt) return fail("The event must end after it starts.");
  let refundPolicy: RefundPolicy = { type: "none" };
  if (f.refundType === "until-days-before") {
    const days = Number(f.refundDays.trim());
    if (!/^\d+$/.test(f.refundDays.trim()) || days > 365) return fail("Refund days must be a whole number from 0 to 365.");
    refundPolicy = { type: "until-days-before", days };
  }
  return ok({ title, description, location, startsAt, endsAt, refundPolicy });
};

// PATCH body for a draft: only what changed. A published event may change only its description.
export const detailsChanges = (event: DetailsSource & Pick<EventDetail, "status">, f: DetailsForm): Result<Partial<DetailsBody>> => {
  if (event.status === "published") {
    const description = f.description.trim();
    if (description.length > 2000) return fail("The description must be at most 2000 characters.");
    return description === (event.description ?? "").trim() ? fail("Nothing has changed.") : ok({ description });
  }
  const body = detailsBody(f);
  if (!body.ok) return body;
  const before = detailsFormOf(event);
  const changes: Partial<DetailsBody> = {};
  const v = body.value;
  if (v.title !== before.title.trim()) changes.title = v.title;
  if (v.description !== before.description.trim()) changes.description = v.description;
  if (v.location !== before.location.trim()) changes.location = v.location;
  if (f.startsAt !== before.startsAt) changes.startsAt = v.startsAt;
  if (f.endsAt !== before.endsAt) changes.endsAt = v.endsAt;
  if (JSON.stringify(v.refundPolicy) !== JSON.stringify(event.refundPolicy ?? { type: "none" })) changes.refundPolicy = v.refundPolicy;
  return Object.keys(changes).length === 0 ? fail("Nothing has changed.") : ok(changes);
};

// POST /orgs/{orgId}/events: a new DRAFT with its tiers (publishing is a separate, deliberate step).
export const createEventBody = (f: DetailsForm, v: Visibility, tiers: TierForm[]): Result<DetailsBody & { visibility: Visibility; status: "draft"; tiers: TierBody[] }> => {
  const details = detailsBody(f);
  if (!details.ok) return details;
  if (tiers.length < 1 || tiers.length > MAX_TIERS) return fail(`An event needs 1 to ${MAX_TIERS} tiers.`);
  const out: TierBody[] = [];
  for (const t of tiers) {
    const tier = tierBody(t, v);
    if (!tier.ok) return tier;
    out.push(tier.value);
  }
  const names = out.map((t) => t.name.toLowerCase());
  if (new Set(names).size !== names.length) return fail("Tier names must be different.");
  return ok({ ...details.value, visibility: v, status: "draft", tiers: out });
};

// ---- Recall ----

export const recallReasonError = (reason: string): string | null => {
  const r = reason.trim();
  if (r.length < 5 || r.length > 500) return "The reason must be 5 to 500 characters. Ticket holders will read it.";
  return null;
};

// The recall dialog repeats the reason, because that is exactly what every ticket holder will read.
export const recallConfirm = (title: string, reason: string): ConfirmText => ({
  title: `Recall ${title} for good?`,
  body: `This cannot be undone. The event comes off sale, holds are released, free tickets cancelled and paid tickets refunded in full. Ticket holders read: "${reason.trim()}"`,
  confirmLabel: "Recall for good",
  danger: true,
});

// ---- Publish, unpublish, delete (the editor's status section) ----

export const publishConfirm = (title: string): ConfirmText => ({
  title: `Publish ${title}?`,
  body: "Students can then see it and get tickets. Its tiers, prices and who can buy can no longer change; the description and the cover still can.",
  confirmLabel: "Publish",
  danger: false,
});

export const unpublishConfirm = (title: string): ConfirmText => ({
  title: `Move ${title} back to draft?`,
  body: "It leaves the events list and only event managers see it. This works only while nobody has a ticket for it.",
  confirmLabel: "Move to draft",
  danger: false,
});

export const deleteDraftConfirm = (title: string): ConfirmText => ({
  title: `Delete ${title}?`,
  body: "The draft, its tiers and its cover image are deleted for good.",
  confirmLabel: "Delete draft",
  danger: true,
});

export const deleteTierConfirm = (name: string): ConfirmText => ({
  title: `Delete the tier ${name}?`,
  body: "The tier and its prices are removed from this draft.",
  confirmLabel: "Delete tier",
  danger: true,
});

// A recall is possible while the event is published and has not started (the API decides).
export const canRecall = (event: Pick<EventDetail, "status" | "startsAt">, permissions: string[], nowMs: number): boolean =>
  permissions.includes("events.recall") && event.status === "published" && Date.parse(event.startsAt) > nowMs;

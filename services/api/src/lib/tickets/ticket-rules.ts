// Pure rules for claiming a ticket.
import type { RefundPolicy } from "../events/event-model";

// Body of POST /events/{eventId}/tickets: exactly a tierId. Written by hand, with no Zod, to keep the bundle small.
export const parseClaimBody = (raw: string | undefined): { ok: true; tierId: string } | { ok: false; error: string } => {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? "");
  } catch {
    return { ok: false, error: "Body must be valid JSON" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  const body = value as Record<string, unknown>;
  const extra = Object.keys(body).find((k) => k !== "tierId");
  if (extra) return { ok: false, error: `Unrecognized key: "${extra}"` };
  if (body.tierId === undefined) return { ok: false, error: "tierId: is required" };
  if (typeof body.tierId !== "string" || body.tierId.trim() === "") return { ok: false, error: "tierId: must be a non-empty string" };
  return { ok: true, tierId: body.tierId };
};

// Positions of the items in the claim transaction (note exists for a free claim only; it never explains a failure) (see claimItems in ticket-claim.ts).
export const CLAIM_ITEM = { tier: 0, ticket: 1, event: 2, note: 3 } as const;

export type ClaimFailure = "event" | "ticket" | "tier" | "conflict";

// Why a cancelled claim transaction failed, from the cancellation codes per item, in the same order as the items.
// In order of priority when several conditions failed: the event is not on sale, the student already has a ticket, the tier is full.
// conflict means no condition was false. Another transaction was touching the same item at that instant, a
// TransactionConflict, so nothing is wrong with the request and it should be retried.
export const claimFailure = (codes: readonly (string | undefined)[]): ClaimFailure => {
  const failed = (i: number) => codes[i] === "ConditionalCheckFailed";
  if (failed(CLAIM_ITEM.event)) return "event";
  if (failed(CLAIM_ITEM.ticket)) return "ticket";
  if (failed(CLAIM_ITEM.tier)) return "tier";
  return "conflict";
};

// PAID HOLDS

// How long a paid ticket stays reserved while the student pays.
export const HOLD_MINUTES = 15;

// When a hold made at `nowIso` ends: expiresAt, an ISO string in the same format as every other timestamp, and ttl in Unix
// SECONDS, the number DynamoDB's TTL reads. The expiry is always compared to the clock, and ttl is only the backstop.
export const holdWindow = (nowIso: string, minutes: number = HOLD_MINUTES): { expiresAt: string; ttl: number } => {
  const ms = Date.parse(nowIso) + minutes * 60_000;
  return { expiresAt: new Date(ms).toISOString(), ttl: Math.floor(ms / 1000) };
};

// The last moment a paid ticket can be cancelled for a refund, fixed at purchase from the event's refund policy.
// null means the policy is none, no refunds, so the ticket gets no refundableUntil field.
export const refundableUntil = (policy: RefundPolicy | undefined, startsAt: string): string | null => {
  if (!policy || policy.type !== "until-days-before") return null;
  return new Date(Date.parse(startsAt) - policy.days * 86_400_000).toISOString();
};
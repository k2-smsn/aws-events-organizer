import { MIN_PAID_PRICE_CENTS, type CheckoutPlan } from "./payment-rules";

type Item = Record<string, unknown>;

// Membership fees. An org may charge ONE fee (membershipFeeCents, 0 or missing = free) for membership until ONE fixed end date
// (membershipExpiresAt, for example the end of the school year). A member's expiresAt says until when they are paid up; the
// rule "an approved member with no expiresAt, or one in the future, is active" (lib/membership.ts) already existed, so a
// member who has not paid yet simply carries an expiresAt that has already passed.

export const feeOf = (org: Item): number => (typeof org.membershipFeeCents === "number" ? org.membershipFeeCents : 0);

// The settings as a pair: a fee needs an end date that is still ahead, and a fee must be payable online.
export const feeSettingsError = (feeCents: number, endsAt: string | null, now: string): string | null => {
  if (feeCents !== 0 && feeCents < MIN_PAID_PRICE_CENTS) {
    return `membershipFeeCents must be 0 (free) or at least ${MIN_PAID_PRICE_CENTS} centavos (PHP ${MIN_PAID_PRICE_CENTS / 100})`;
  }
  if (feeCents > 0 && endsAt === null) return "membershipExpiresAt is required when there is a membership fee";
  if (feeCents > 0 && endsAt !== null && endsAt <= now) return "membershipExpiresAt must be in the future when there is a membership fee";
  return null;
};

// When approving an application: in an org with a fee the new member is "awaiting payment" (expiresAt = the approval time,
// which has already passed, so they are not active yet); in a free org there is no expiry at all.
export const approvalExpiresAt = (org: Item, now: string): string | undefined => (feeOf(org) > 0 ? now : undefined);

// Can this member pay the fee now? Either yes (with the member and the org, now known to exist) or why not. Status 404 = nothing
// to pay for, 409 = not possible right now.
type Payable = { ok: true; member: Item; org: Item } | { ok: false; status: 404 | 409; error: string };
const checkPayable = (member: Item | undefined, org: Item | undefined, now: string): Payable => {
  const no = (status: 404 | 409, error: string): Payable => ({ ok: false, status, error });
  if (!member) return no(404, "You are not a member of this org");
  if (!org || org.status !== "active") return no(404, "Org not found");
  if (member.status !== "approved") return no(409, "Your application has not been approved yet");
  if (feeOf(org) <= 0) return no(409, "This org has no membership fee");
  const endsAt = org.membershipExpiresAt as string | undefined;
  if (!endsAt) return no(409, "The org has not set a membership end date yet");
  if (endsAt <= now) return no(409, "The membership term has ended. Ask the officers to set the new end date");
  const expiresAt = member.expiresAt as string | undefined;
  if (expiresAt === undefined) return no(409, "Your membership does not expire, so there is nothing to pay");
  if (expiresAt >= endsAt) return no(409, "You are already a member until the end of the current term");
  return { ok: true, member, org };
};

// For the "Pay the fee" button: the same rule the checkout uses.
export const canPayMembership = (member: Item, org: Item | undefined, now: string): boolean => checkPayable(member, org, now).ok;

// A checkout page that was never paid blocks a new one for this long; after that a new payment replaces it (the old page, if
// someone still pays on it, is then an orphan payment and is refunded).
export const MEMBERSHIP_PAYMENT_STALE_MS = 60 * 60_000;
export const staleBefore = (now: string): string => new Date(Date.parse(now) - MEMBERSHIP_PAYMENT_STALE_MS).toISOString();

// What POST /orgs/{orgId}/membership/checkout should do (same four answers as a ticket's checkout, see planCheckout).
export const planMembershipCheckout = (member: Item | undefined, org: Item | undefined, payment: Item | undefined, now: string): CheckoutPlan => {
  const checked = checkPayable(member, org, now);
  if (!checked.ok) return { action: "refuse", status: checked.status, error: checked.error };
  const paymentId = checked.member.pendingPaymentId as string | undefined;
  const pendingAt = checked.member.pendingPaymentAt as string | undefined;
  if (paymentId && pendingAt && pendingAt > staleBefore(now) && payment?.status === "pending") {
    const checkoutUrl = payment.checkoutUrl as string | undefined;
    return checkoutUrl ? { action: "reuse", paymentId, checkoutUrl } : { action: "resume", paymentId };
  }
  return { action: "create" };
};

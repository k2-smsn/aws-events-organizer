import { MIN_PAID_PRICE_CENTS, type CheckoutPlan } from "../payments/payment-rules";
import { feeOf, paidCurrentTerm } from "./membership";

type Item = Record<string, unknown>;

// Membership fees. An org may charge ONE fee, membershipFeeCents, where 0 or missing means free, for its current TERM.
// termId names the term and membershipExpiresAt is when it ends, for example the end of the school year. A member who pays
// stores the term they paid for, paidTermId, and lib/membership/membership.ts decides from these who is active.

// The settings as a pair: a fee needs an end date that is still ahead, and a fee must be payable online.
export const feeSettingsError = (feeCents: number, endsAt: string | null, now: string): string | null => {
  if (feeCents !== 0 && feeCents < MIN_PAID_PRICE_CENTS) {
    return `membershipFeeCents must be 0 (free) or at least ${MIN_PAID_PRICE_CENTS} centavos (PHP ${MIN_PAID_PRICE_CENTS / 100})`;
  }
  if (feeCents > 0 && endsAt === null) return "membershipExpiresAt is required when there is a membership fee";
  if (feeCents > 0 && endsAt !== null && endsAt <= now) return "membershipExpiresAt must be in the future when there is a membership fee";
  return null;
};

// The fee is fixed for a running term. Every member of a term pays the same amount, and a fee changed in the middle of a term
// would leave some members paid at the old price and others suddenly unpaid. Officers change it once the term has ended, or
// when there is no term, together with the next end date. null means the change is allowed.
// Example: the term runs until 31 May at PHP 250.00. On 1 March an officer tries PHP 300.00 and is refused. On 2 June it is fine.
export const feeLockError = (org: Item, newFeeCents: number, now: string): string | null => {
  if (newFeeCents === feeOf(org)) return null;
  const endsAt = org.membershipExpiresAt;
  const running = typeof org.termId === "string" && typeof endsAt === "string" && endsAt > now;
  return running ? "The membership fee cannot change while a term is running. Change it after the term ends" : null;
};

// The term after officers set the end date (update-org). While the current term is still running, a new date EDITS it: the
// term keeps its id, so everyone who paid for it follows the new date. Once it has ended (or if there was none), a date OPENS
// a new term with a new id, which everyone pays for again. Clearing the date (only possible in a free org) ends the term.
//   Example: the term ends 31 May. On 1 April the officers move it to 30 June: Ana, who paid, is now paid up until 30 June.
//   On 2 July they set 31 May next year: a new term, and Ana pays again.
export const termAfterEdit = (org: Item, endsAt: string | null, now: string, newId: () => string): string | null => {
  if (endsAt === null) return null;
  const current = org.membershipExpiresAt as string | undefined;
  const running = typeof org.termId === "string" && current !== undefined && current > now;
  return running ? (org.termId as string) : newId();
};

// Whether this member can pay the fee now: either yes, with the member and the org, now known to exist, or why not. Status
// 404 means nothing to pay for, and 409 means not possible right now.
type Payable = { ok: true; member: Item; org: Item } | { ok: false; status: 404 | 409; error: string };
const checkPayable = (member: Item | undefined, org: Item | undefined, now: string): Payable => {
  const no = (status: 404 | 409, error: string): Payable => ({ ok: false, status, error });
  if (!member) return no(404, "You are not a member of this org");
  if (!org || org.status !== "active") return no(404, "Org not found");
  if (member.status !== "approved") return no(409, "Your application has not been approved yet");
  if (feeOf(org) <= 0) return no(409, "This org has no membership fee");
  const endsAt = org.membershipExpiresAt as string | undefined;
  if (!endsAt || typeof org.termId !== "string") return no(409, "The org has not set a membership end date yet");
  if (endsAt <= now) return no(409, "The membership term has ended. Ask the officers to set the new end date");
  if (member.refundRequestedAt) return no(409, "Your fee refund is still being processed. Please try again in a few minutes");
  if (paidCurrentTerm(member, org)) return no(409, "You are already a member until the end of the current term");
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

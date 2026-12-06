import type { Membership, Org } from "../api/types";
import { formatDateTime, formatPrice } from "./format";
import type { CheckoutNotice, CheckoutReturn } from "./tickets";

// Same rule as the API (services/api application-window.ts); the server decides when you press Apply.
export type ApplyState = "open" | "not-open-yet" | "closed";

export const applyState = (org: Pick<Org, "applicationsOpenAt" | "applicationsCloseAt">, nowIso: string): ApplyState => {
  if (org.applicationsOpenAt && nowIso < org.applicationsOpenAt) return "not-open-yet";
  if (org.applicationsCloseAt && nowIso >= org.applicationsCloseAt) return "closed";
  return "open";
};

export const windowText = (org: Pick<Org, "applicationsOpenAt" | "applicationsCloseAt">, state: ApplyState): string | null => {
  if (state === "closed") return "Applications are closed";
  if (state === "not-open-yet" && org.applicationsOpenAt) return `Applications open ${formatDateTime(org.applicationsOpenAt)}`;
  if (state === "open" && org.applicationsCloseAt) return `Applications close ${formatDateTime(org.applicationsCloseAt)}`;
  return null; // no window: always open
};

// ---- An inactive org (Step 12d) ----
// The admin deactivated it: its members still see it, read-only. Nobody can apply, pay or renew (the API refuses too).
export const isInactive = (org: Pick<Org, "status">): boolean => org.status === "inactive";

export const inactiveText = (org: Pick<Org, "deactivateReason">): string =>
  `This organization is inactive. Nothing can be changed until the admin reactivates it.${org.deactivateReason ? ` Reason: ${org.deactivateReason}` : ""}`;

export const membershipFor = (memberships: Membership[], orgId: string): Membership | undefined =>
  memberships.find((m) => m.orgId === orgId);

// Same rule as the API (apply-to-org): a visitor applies, and so does someone who was declined or removed (Step 12c). The
// application window is checked separately (applyState).
export const mayApply = (m: Pick<Membership, "status"> | undefined): boolean => !m || m.status === "rejected" || m.status === "removed";

export const applyLabel = (m: Pick<Membership, "status"> | undefined, busy: boolean): string =>
  busy ? "Applying..." : m ? "Apply again" : "Apply to join";

// ---- Membership fees ----

// What the org charges, for its card (null for a free org).
export const feeText = (org: Pick<Org, "membershipFeeCents" | "membershipExpiresAt">): string | null =>
  org.membershipFeeCents ? `Membership fee ${formatPrice(org.membershipFeeCents)}${org.membershipExpiresAt ? `, valid until ${formatDateTime(org.membershipExpiresAt)}` : ""}` : null;

type FeeMembership = Pick<Membership, "status" | "active" | "expiresAt" | "canPay" | "canRenew" | "feeCents" | "termEndsAt" | "orgActive">;

// Approved, but not an active member right now: the fee is not paid yet, or the term ended and they have not rejoined the next
// one (nobody is carried into a new term: they renew, or pay).
export const notActive = (m: FeeMembership): boolean => m.status === "approved" && !m.active;

// The badge of an approved member who is not active: the org is inactive, a fee to pay, or a membership that ended.
export const notActiveBadge = (m: FeeMembership): string => (m.orgActive === false ? "Org inactive" : m.canPay ? "Membership fee due" : "Membership ended");

// The line under an approved member's badge about their term and fee (null when there is nothing to say).
export const membershipFeeNote = (m: FeeMembership): string | null => {
  if (m.status !== "approved" || m.orgActive === false) return null; // an inactive org: the page's banner says it
  if (notActive(m)) {
    if (m.canPay) return "Pay the membership fee to become an active member.";
    if (m.canRenew) return "Your membership has ended. Renew it to become an active member again.";
    return "Your membership has ended. The officers have not opened the next term yet.";
  }
  if (m.expiresAt) return `Paid up until ${formatDateTime(m.expiresAt)}.`;
  return m.termEndsAt ? `Member until ${formatDateTime(m.termEndsAt)}.` : null;
};

// The label of the Renew button (a free term), or null when there is nothing to renew.
export const renewLabel = (m: FeeMembership, busy: boolean): string | null => (m.canRenew ? (busy ? "Renewing..." : "Renew membership") : null);

// The label of the pay button, or null when there is nothing to pay.
export const payFeeLabel = (m: FeeMembership, busy: boolean): string | null => {
  if (!m.canPay || !m.feeCents) return null;
  if (busy) return "Opening payment...";
  return notActive(m) ? `Pay ${formatPrice(m.feeCents)} membership fee` : `Renew for ${formatPrice(m.feeCents)}`;
};

// The message at the top of the page after the student comes back from PayMongo (null = nothing to say). The ticket page's
// notice has the same shape. A fee can only be paid by a member, so "some fee can still be paid" means the webhook has not
// confirmed the payment yet.
export const membershipReturnNotice = (returned: CheckoutReturn, memberships: Pick<Membership, "canPay">[]): CheckoutNotice | null => {
  if (returned === "success") {
    return memberships.some((m) => m.canPay)
      ? { tone: "warning", text: "Payment received. Confirming your membership, this usually takes a few seconds..." }
      : { tone: "success", text: "Payment received. Your membership is up to date." };
  }
  return returned === "cancelled" ? { tone: "warning", text: "Payment cancelled. You have not been charged." } : null;
};

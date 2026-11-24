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

export const membershipFor = (memberships: Membership[], orgId: string): Membership | undefined =>
  memberships.find((m) => m.orgId === orgId);

// ---- Membership fees ----

// What the org charges, for its card (null for a free org).
export const feeText = (org: Pick<Org, "membershipFeeCents" | "membershipExpiresAt">): string | null =>
  org.membershipFeeCents ? `Membership fee ${formatPrice(org.membershipFeeCents)}${org.membershipExpiresAt ? `, valid until ${formatDateTime(org.membershipExpiresAt)}` : ""}` : null;

type FeeMembership = Pick<Membership, "status" | "active" | "expiresAt" | "canPay" | "feeCents" | "termEndsAt">;

// "Fee due" = approved, but not an active member yet (or no longer): the fee has to be paid.
export const feeDue = (m: FeeMembership): boolean => m.status === "approved" && !m.active;

// The line under an approved member's badge about their fee (null when there is nothing to say).
export const membershipFeeNote = (m: FeeMembership): string | null => {
  if (m.status !== "approved") return null;
  if (feeDue(m)) {
    return m.canPay ? "Pay the membership fee to become an active member." : "Your membership has expired. The officers have not opened the next term yet.";
  }
  return m.expiresAt ? `Paid up until ${formatDateTime(m.expiresAt)}.` : null;
};

// The label of the pay button, or null when there is nothing to pay.
export const payFeeLabel = (m: FeeMembership, busy: boolean): string | null => {
  if (!m.canPay || !m.feeCents) return null;
  if (busy) return "Opening payment...";
  return feeDue(m) ? `Pay ${formatPrice(m.feeCents)} membership fee` : `Renew for ${formatPrice(m.feeCents)}`;
};

// The message at the top of the page after the student comes back from PayMongo (null = nothing to say). The ticket page's
// notice has the same shape. A fee can only be paid by a member, so "some fee can still be paid" means the webhook has not
// confirmed the payment yet.
export const membershipReturnNotice = (returned: CheckoutReturn, memberships: Pick<Membership, "canPay">[]): CheckoutNotice | null => {
  if (returned === "success") {
    return memberships.some((m) => m.canPay)
      ? { tone: "amber", text: "Payment received. Confirming your membership, this usually takes a few seconds..." }
      : { tone: "green", text: "Payment received. Your membership is up to date." };
  }
  return returned === "cancelled" ? { tone: "amber", text: "Payment cancelled. You have not been charged." } : null;
};

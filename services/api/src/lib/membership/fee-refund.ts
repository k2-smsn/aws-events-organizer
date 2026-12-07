// The refund window of a membership fee. Pure rules with no imports, so any handler can use them without pulling in more code.
//
// A student may take their membership fee back, in full and without asking anyone, for FEE_REFUND_DAYS days after paying,
// but never after the term they paid for has ended. The end of that window is fixed when the money arrives and stored on the
// payment as refundableUntil. An officer who removes the member inside the window refunds the fee as part of the removal.
// After the window nobody does: there is no officer refund and no refund when an org is deactivated. Fees paid before the
// window existed have none, so they cannot be refunded.
// Example: Ana pays PHP 250.00 on 1 Dec for a term that ends 31 May. She can refund it until 29 Dec. Ben pays on 20 May, so
// his window ends with the term, on 31 May.

type Item = Record<string, unknown>;

export const FEE_REFUND_DAYS = 28;

// The last moment a fee paid at `paidAt` for a term ending `termEndsAt` can be refunded (both ISO strings).
export const feeRefundableUntil = (paidAt: string, termEndsAt: string): string => {
  const until = new Date(Date.parse(paidAt) + FEE_REFUND_DAYS * 86_400_000).toISOString();
  return until < termEndsAt ? until : termEndsAt;
};

// A paid membership fee whose window is still open at `now`.
export const feeRefundOpen = (payment: Item | undefined, now: string): boolean =>
  payment?.purpose === "membership" && payment.status === "paid" && typeof payment.refundableUntil === "string" && payment.refundableUntil >= now;

// Is `payment` the member's latest fee, with no refund asked for yet and its window open? (The refund code works on the
// member's LAST fee only: lastPaymentId.)
const refundableFeeOf = (member: Item, payment: Item | undefined, now: string): boolean =>
  typeof member.lastPaymentId === "string" && payment?.paymentId === member.lastPaymentId && !member.refundRequestedAt && feeRefundOpen(payment, now);

// Whether the member may refund their own fee now with POST /orgs/{orgId}/membership/refund: null for yes, else why not,
// with the status the API answers. `payment` is the member's last fee payment, read by the handler, absent when there is none.
export const selfRefundRefusal = (member: Item | undefined, payment: Item | undefined, now: string): { status: 404 | 409; error: string } | null => {
  if (!member) return { status: 404, error: "You are not a member of this org" };
  if (member.status !== "approved") return { status: 409, error: "Only a current member can refund the membership fee" };
  if (typeof member.lastPaymentId !== "string" || !payment) return { status: 409, error: "You have no membership fee to refund" };
  if (member.refundRequestedAt) return { status: 409, error: "A refund of your fee is already on its way" };
  if (!refundableFeeOf(member, payment, now)) return { status: 409, error: `This fee can no longer be refunded: the ${FEE_REFUND_DAYS}-day refund window has ended` };
  return null;
};

// Does removing this member now also refund their fee? (The removal itself checks the member's status.)
export const removalRefundsFee = (member: Item, payment: Item | undefined, now: string): boolean => refundableFeeOf(member, payment, now);

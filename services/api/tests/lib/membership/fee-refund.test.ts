import { describe, expect, it } from "vitest";
import { FEE_REFUND_DAYS, feeRefundableUntil, feeRefundOpen, removalRefundsFee, selfRefundRefusal } from "../../../src/lib/membership/fee-refund";

// 12e: the 28-day refund window of a membership fee.
const PAID = "2030-12-01T08:00:00.000Z";
const TERM_END = "2031-05-31T15:59:59.000Z";
const UNTIL = "2030-12-29T08:00:00.000Z";
const fee = (over: Record<string, unknown> = {}) => ({ paymentId: "p1", purpose: "membership", status: "paid", refundableUntil: UNTIL, ...over });
const member = (over: Record<string, unknown> = {}) => ({ status: "approved", lastPaymentId: "p1", ...over });

describe("feeRefundableUntil", () => {
  it("is 28 days after paying", () => {
    expect(FEE_REFUND_DAYS).toBe(28);
    expect(feeRefundableUntil(PAID, TERM_END)).toBe(UNTIL);
  });
  it("never runs past the end of the term (Ben pays 11 days before it ends)", () => {
    expect(feeRefundableUntil("2031-05-20T00:00:00.000Z", TERM_END)).toBe(TERM_END);
  });
});

describe("feeRefundOpen", () => {
  it("a paid fee up to and including the last moment of its window", () => {
    expect(feeRefundOpen(fee(), PAID)).toBe(true);
    expect(feeRefundOpen(fee(), UNTIL)).toBe(true);
    expect(feeRefundOpen(fee(), "2030-12-29T08:00:00.001Z")).toBe(false);
  });
  it("not a ticket payment, not a payment already being refunded, not a fee from before 12e (no window), not nothing", () => {
    expect(feeRefundOpen(fee({ purpose: undefined }), PAID)).toBe(false);
    for (const status of ["pending", "needs_refund", "refunding", "refunded", "refund_failed"]) expect(feeRefundOpen(fee({ status }), PAID), status).toBe(false);
    expect(feeRefundOpen(fee({ refundableUntil: undefined }), PAID)).toBe(false);
    expect(feeRefundOpen(undefined, PAID)).toBe(false);
  });
});

describe("selfRefundRefusal", () => {
  it("null (allowed) for an approved member's last fee inside its window", () => {
    expect(selfRefundRefusal(member(), fee(), PAID)).toBeNull();
  });
  it("each refusal, in order", () => {
    expect(selfRefundRefusal(undefined, undefined, PAID)).toEqual({ status: 404, error: "You are not a member of this org" });
    for (const status of ["pending", "rejected", "removed"]) expect(selfRefundRefusal(member({ status }), fee(), PAID)?.error, status).toBe("Only a current member can refund the membership fee");
    expect(selfRefundRefusal(member({ lastPaymentId: undefined }), undefined, PAID)?.error).toBe("You have no membership fee to refund");
    expect(selfRefundRefusal(member(), undefined, PAID)?.error).toBe("You have no membership fee to refund"); // the payment vanished
    expect(selfRefundRefusal(member({ refundRequestedAt: PAID }), fee(), PAID)?.error).toBe("A refund of your fee is already on its way");
    expect(selfRefundRefusal(member(), fee(), "2031-01-01T00:00:00.000Z")).toEqual({ status: 409, error: "This fee can no longer be refunded: the 28-day refund window has ended" });
  });
  it("a payment that is not the member's LAST fee is refused (an old term's fee)", () => {
    expect(selfRefundRefusal(member({ lastPaymentId: "p2" }), fee(), PAID)?.status).toBe(409);
  });
});

describe("removalRefundsFee", () => {
  it("only inside the window, for the member's last fee, with no refund asked for yet", () => {
    expect(removalRefundsFee(member(), fee(), PAID)).toBe(true);
    expect(removalRefundsFee(member(), fee(), "2031-01-01T00:00:00.000Z")).toBe(false);
    expect(removalRefundsFee(member({ refundRequestedAt: PAID }), fee(), PAID)).toBe(false);
    expect(removalRefundsFee(member({ lastPaymentId: undefined }), fee(), PAID)).toBe(false);
    expect(removalRefundsFee(member(), undefined, PAID)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { canPayMembership, feeLockError, feeSettingsError, MEMBERSHIP_PAYMENT_STALE_MS, planMembershipCheckout, staleBefore, termAfterEdit } from "../../../src/lib/membership/membership-fee";
import { MIN_PAID_PRICE_CENTS } from "../../../src/lib/payments/payment-rules";

const NOW = "2030-01-01T00:10:00.000Z";
const TERM_END = "2030-06-01T00:00:00.000Z";
const org = (over: Record<string, unknown> = {}) => ({ status: "active", name: "Chess Club", membershipFeeCents: 25000, termId: "t2", membershipExpiresAt: TERM_END, ...over });
const member = (over: Record<string, unknown> = {}) => ({ status: "approved", ...over });
const refuse = (status: number, error: string) => ({ action: "refuse", status, error });

describe("feeSettingsError", () => {
  it("accepts a free org, with or without an end date", () => {
    expect(feeSettingsError(0, null, NOW)).toBeNull();
    expect(feeSettingsError(0, TERM_END, NOW)).toBeNull();
  });
  it("a fee must be payable online", () => {
    expect(feeSettingsError(MIN_PAID_PRICE_CENTS, TERM_END, NOW)).toBeNull();
    expect(feeSettingsError(MIN_PAID_PRICE_CENTS - 1, TERM_END, NOW)).toContain("at least 2000");
    expect(feeSettingsError(1, TERM_END, NOW)).toContain("0 (free) or at least");
  });
  it("a fee needs an end date, and it must still be ahead", () => {
    expect(feeSettingsError(25000, null, NOW)).toContain("required");
    expect(feeSettingsError(25000, NOW, NOW)).toContain("in the future");
    expect(feeSettingsError(25000, "2029-01-01T00:00:00.000Z", NOW)).toContain("in the future");
  });
});

describe("termAfterEdit", () => {
  const newId = () => "new";
  it("a new date while the term runs EDITS it: same id, so the members who paid follow the date", () => {
    expect(termAfterEdit(org(), "2030-07-01T00:00:00.000Z", NOW, newId)).toBe("t2");
    expect(termAfterEdit(org(), "2030-03-01T00:00:00.000Z", NOW, newId)).toBe("t2"); // earlier, still the same term
  });
  it("a date after the term has ended, or the first date, OPENS a new term", () => {
    expect(termAfterEdit(org({ membershipExpiresAt: NOW }), TERM_END, NOW, newId)).toBe("new");
    expect(termAfterEdit(org({ membershipExpiresAt: "2029-06-01T00:00:00.000Z" }), TERM_END, NOW, newId)).toBe("new");
    expect(termAfterEdit(org({ membershipExpiresAt: undefined, termId: undefined }), TERM_END, NOW, newId)).toBe("new");
    expect(termAfterEdit(org({ termId: undefined }), TERM_END, NOW, newId)).toBe("new"); // an org from before terms
  });
  it("clearing the date ends the term", () => {
    expect(termAfterEdit(org(), null, NOW, newId)).toBeNull();
  });
});

describe("who can pay the fee", () => {
  it("an approved member who has not paid for the current term can", () => {
    expect(canPayMembership(member(), org(), NOW)).toBe(true); // approved, or joined while the org was free
    expect(canPayMembership(member({ paidTermId: "t1" }), org(), NOW)).toBe(true); // paid for last year's term: renew
  });
  it.each([
    ["an application that is not approved", member({ status: "pending" }), org()],
    ["a member who paid for the current term", member({ paidTermId: "t2" }), org()],
    ["an org without a fee", member(), org({ membershipFeeCents: 0 })],
    ["an org whose term has ended", member(), org({ membershipExpiresAt: "2029-12-01T00:00:00.000Z" })],
    ["an org with a fee but no end date", member(), org({ membershipExpiresAt: undefined })],
    ["an org from before terms (no termId until its date is saved again)", member(), org({ termId: undefined })],
    ["an inactive org", member(), org({ status: "inactive" })],
    ["a member whose fee refund is still being processed (12e)", member({ refundRequestedAt: NOW }), org()],
    ["a missing org", member(), undefined],
  ])("cannot: %s", (_label, m, o) => {
    expect(canPayMembership(m, o as never, NOW)).toBe(false);
  });
});

describe("feeLockError (12e)", () => {
  it("refuses any change of the fee while a term runs, also from free to paid and back", () => {
    expect(feeLockError(org(), 30000, NOW)).toBe("The membership fee cannot change while a term is running. Change it after the term ends");
    expect(feeLockError(org(), 0, NOW)).not.toBeNull();
    expect(feeLockError(org({ membershipFeeCents: undefined }), 25000, NOW)).not.toBeNull();
  });
  it("allows the same fee, a change after the term ended, and a change in an org without terms", () => {
    expect(feeLockError(org(), 25000, NOW)).toBeNull();
    expect(feeLockError(org({ membershipExpiresAt: "2029-12-01T00:00:00.000Z" }), 30000, NOW)).toBeNull();
    expect(feeLockError(org({ termId: undefined, membershipExpiresAt: undefined, membershipFeeCents: undefined }), 30000, NOW)).toBeNull();
  });
  it("the very end of the term still counts as running only before it", () => {
    expect(feeLockError(org(), 30000, TERM_END)).toBeNull();
  });
});

describe("planMembershipCheckout", () => {
  it("first click: create", () => expect(planMembershipCheckout(member(), org(), undefined, NOW)).toEqual({ action: "create" }));

  it("refuses with a reason", () => {
    expect(planMembershipCheckout(undefined, org(), undefined, NOW)).toEqual(refuse(404, "You are not a member of this org"));
    expect(planMembershipCheckout(member(), undefined, undefined, NOW)).toEqual(refuse(404, "Org not found"));
    expect(planMembershipCheckout(member({ status: "pending" }), org(), undefined, NOW)).toMatchObject({ status: 409, error: "Your application has not been approved yet" });
    expect(planMembershipCheckout(member(), org({ membershipFeeCents: 0 }), undefined, NOW)).toMatchObject({ error: "This org has no membership fee" });
    expect(planMembershipCheckout(member(), org({ membershipExpiresAt: undefined }), undefined, NOW)).toMatchObject({ status: 409 });
    expect(planMembershipCheckout(member(), org({ membershipExpiresAt: NOW }), undefined, NOW)).toMatchObject({ error: expect.stringContaining("term has ended") });
    expect(planMembershipCheckout(member({ paidTermId: "t2" }), org(), undefined, NOW)).toMatchObject({ error: expect.stringContaining("already a member") });
  });

  describe("an unpaid checkout page", () => {
    const fresh = "2030-01-01T00:05:00.000Z";
    const linked = (over: Record<string, unknown> = {}) => member({ pendingPaymentId: "p1", pendingPaymentAt: fresh, ...over });
    it("is reused while it is fresh, and resumed when PayMongo was never asked", () => {
      expect(planMembershipCheckout(linked(), org(), { status: "pending", checkoutUrl: "https://c/1" }, NOW)).toEqual({ action: "reuse", paymentId: "p1", checkoutUrl: "https://c/1" });
      expect(planMembershipCheckout(linked(), org(), { status: "pending" }, NOW)).toEqual({ action: "resume", paymentId: "p1" });
    });
    it("is replaced when it is more than an hour old, or its payment is not pending", () => {
      const old = new Date(Date.parse(NOW) - MEMBERSHIP_PAYMENT_STALE_MS - 1000).toISOString();
      expect(planMembershipCheckout(linked({ pendingPaymentAt: old }), org(), { status: "pending", checkoutUrl: "u" }, NOW)).toEqual({ action: "create" });
      expect(planMembershipCheckout(linked(), org(), { status: "paid" }, NOW)).toEqual({ action: "create" });
      expect(planMembershipCheckout(linked(), org(), undefined, NOW)).toEqual({ action: "create" });
    });
  });

  it("staleBefore is one hour back", () => {
    expect(staleBefore(NOW)).toBe("2030-01-01T23:10:00.000Z".replace("2030-01-01T23", "2029-12-31T23"));
  });
});

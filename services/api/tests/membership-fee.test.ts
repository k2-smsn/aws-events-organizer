import { describe, expect, it } from "vitest";
import { approvalExpiresAt, canPayMembership, feeOf, feeSettingsError, MEMBERSHIP_PAYMENT_STALE_MS, planMembershipCheckout, staleBefore } from "../src/lib/membership-fee";
import { MIN_PAID_PRICE_CENTS } from "../src/lib/payment-rules";

const NOW = "2030-01-01T00:10:00.000Z";
const TERM_END = "2030-06-01T00:00:00.000Z";
const org = (over: Record<string, unknown> = {}) => ({ status: "active", name: "Chess Club", membershipFeeCents: 25000, membershipExpiresAt: TERM_END, ...over });
const member = (over: Record<string, unknown> = {}) => ({ status: "approved", expiresAt: "2030-01-01T00:00:00.000Z", ...over });
const refuse = (status: number, error: string) => ({ action: "refuse", status, error });

describe("feeOf", () => {
  it("is the org's fee, or 0 when there is none", () => {
    expect(feeOf({ membershipFeeCents: 25000 })).toBe(25000);
    for (const o of [{}, { membershipFeeCents: null }, { membershipFeeCents: "x" }, { membershipFeeCents: 0 }]) expect(feeOf(o)).toBe(0);
  });
});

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

describe("approvalExpiresAt", () => {
  it("a new member of a fee org starts awaiting payment (an expiry that has already passed)", () => {
    expect(approvalExpiresAt(org(), NOW)).toBe(NOW);
  });
  it("a free org's members never expire", () => {
    expect(approvalExpiresAt(org({ membershipFeeCents: 0 }), NOW)).toBeUndefined();
    expect(approvalExpiresAt({}, NOW)).toBeUndefined();
  });
});

describe("who can pay the fee", () => {
  it("an approved member whose paid-up date is before the term end can", () => {
    expect(canPayMembership(member(), org(), NOW)).toBe(true);
    expect(canPayMembership(member({ expiresAt: "2029-01-01T00:00:00.000Z" }), org(), NOW)).toBe(true); // lapsed: renew
  });
  it.each([
    ["an application that is not approved", member({ status: "pending" }), org()],
    ["a member who is paid up until the term end", member({ expiresAt: TERM_END }), org()],
    ["a member with no expiry (they joined before the fee: they stay members)", member({ expiresAt: undefined }), org()],
    ["an org without a fee", member(), org({ membershipFeeCents: 0 })],
    ["an org whose term has ended", member(), org({ membershipExpiresAt: "2029-12-01T00:00:00.000Z" })],
    ["an org with a fee but no end date", member(), org({ membershipExpiresAt: undefined })],
    ["an inactive org", member(), org({ status: "inactive" })],
    ["a missing org", member(), undefined],
  ])("cannot: %s", (_label, m, o) => {
    expect(canPayMembership(m, o as never, NOW)).toBe(false);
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
    expect(planMembershipCheckout(member({ expiresAt: undefined }), org(), undefined, NOW)).toMatchObject({ error: expect.stringContaining("does not expire") });
    expect(planMembershipCheckout(member({ expiresAt: TERM_END }), org(), undefined, NOW)).toMatchObject({ error: expect.stringContaining("already a member") });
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

import { describe, expect, it } from "vitest";
import { amountMatches, MIN_PAID_PRICE_CENTS, planCheckout, purposeOf, returnOrigin, returnUrls } from "../../../src/lib/payments/payment-rules";

const NOW = "2030-01-01T00:10:00.000Z";

describe("return addresses", () => {
  it("only accepts the hosted app and the local dev server", () => {
    const web = "https://abc.cloudfront.net";
    expect(returnOrigin(web, web)).toBe(web);
    expect(returnOrigin("http://localhost:5173", web)).toBe("http://localhost:5173");
    expect(returnOrigin("https://evil.example", web)).toBe(web);
    expect(returnOrigin(undefined, web)).toBe(web);
  });
  it("builds the success and cancel addresses of the page that asked", () => {
    expect(returnUrls("https://w", "/events/e%201")).toEqual({ successUrl: "https://w/events/e%201?checkout=success", cancelUrl: "https://w/events/e%201?checkout=cancelled" });
    expect(returnUrls("https://w", "/orgs")).toEqual({ successUrl: "https://w/orgs?checkout=success", cancelUrl: "https://w/orgs?checkout=cancelled" });
  });
});

describe("planCheckout", () => {
  const ticket = (over: Record<string, unknown> = {}) => ({ status: "held", holdExpiresAt: "2030-01-01T00:15:00.000Z", pricePaidCents: 15000, ...over });
  const ev = (over: Record<string, unknown> = {}) => ({ status: "published", startsAt: "2030-02-01T00:00:00.000Z", ...over });
  const refuse = (status: number, error: string) => ({ action: "refuse", status, error });

  it("first click: create", () => expect(planCheckout(ticket(), ev(), undefined, NOW)).toEqual({ action: "create" }));
  it("refuses with a reason", () => {
    expect(planCheckout(undefined, ev(), undefined, NOW)).toMatchObject(refuse(404, "You have no ticket to pay for on this event"));
    expect(planCheckout(ticket({ status: "confirmed" }), ev(), undefined, NOW)).toMatchObject({ status: 409 });
    expect(planCheckout(ticket({ status: "refund_pending" }), ev(), undefined, NOW)).toMatchObject({ error: "This ticket cannot be paid for" });
    expect(planCheckout(ticket({ holdExpiresAt: NOW }), ev(), undefined, NOW)).toMatchObject({ error: expect.stringContaining("expired") });
    expect(planCheckout(ticket(), ev({ status: "recalled" }), undefined, NOW)).toMatchObject({ error: "This event is no longer on sale" });
    expect(planCheckout(ticket(), undefined, undefined, NOW)).toMatchObject({ status: 409 });
    expect(planCheckout(ticket(), ev({ startsAt: NOW }), undefined, NOW)).toMatchObject({ error: "This event has already started" });
    expect(planCheckout(ticket({ pricePaidCents: 0 }), ev(), undefined, NOW)).toMatchObject({ status: 409 });
    expect(planCheckout(ticket({ pricePaidCents: MIN_PAID_PRICE_CENTS - 1 }), ev(), undefined, NOW)).toMatchObject({ status: 409 });
  });
  it("a linked payment: reuse the page, resume without one, refuse once processed or missing", () => {
    const linked = ticket({ paymentId: "p1" });
    expect(planCheckout(linked, ev(), { status: "pending", checkoutUrl: "https://c/1" }, NOW)).toEqual({ action: "reuse", paymentId: "p1", checkoutUrl: "https://c/1" });
    expect(planCheckout(linked, ev(), { status: "pending" }, NOW)).toEqual({ action: "resume", paymentId: "p1" });
    expect(planCheckout(linked, ev(), { status: "paid" }, NOW)).toMatchObject({ action: "refuse" });
    expect(planCheckout(linked, ev(), { status: "needs_refund" }, NOW)).toMatchObject({ action: "refuse" });
    expect(planCheckout(linked, ev(), undefined, NOW)).toMatchObject({ action: "refuse" });
  });
});

describe("amountMatches", () => {
  it("compares only when PayMongo reported an amount", () => {
    const paid = (amountCents: number | null) => ({ paymentRef: "p", checkoutSessionId: null, paymongoPaymentId: null, amountCents });
    expect(amountMatches(paid(15000), { amountCents: 15000 })).toBe(true);
    expect(amountMatches(paid(14000), { amountCents: 15000 })).toBe(false);
    expect(amountMatches(paid(null), { amountCents: 15000 })).toBe(true);
  });
});

describe("purposeOf", () => {
  it("a payment is a membership only when it says so (older payments are tickets)", () => {
    expect(purposeOf({ purpose: "membership" })).toBe("membership");
    for (const p of [{}, { purpose: "ticket" }, { purpose: "other" }]) expect(purposeOf(p)).toBe("ticket");
  });
});

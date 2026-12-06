import { describe, expect, it } from "vitest";
import type { EventDetail, MyTicket, Tier } from "../src/api/types";
import { cancelDialog, cancelLabel, refundNote, checkoutNotice, checkoutReturn, formatCountdown, hasQrCode, isActiveTicket, msLeft, payLabel, ticketStatusLabel, ticketStatusTone, tierAction } from "../src/lib/tickets";

const NOW = Date.parse("2030-06-15T12:00:00Z");

const tier = (over: Partial<Tier> = {}): Tier => ({
  tierId: "t1", name: "General", capacity: 10, available: 5, soldOut: false,
  priceCents: 0, regularPriceCents: 0, earlyBirdActive: false, earlyBirdUntil: null, ...over,
});
const event = (over: Partial<EventDetail> = {}): EventDetail => ({
  eventId: "e1", orgId: "o1", orgName: "Org", title: "T", description: "", location: "L",
  startsAt: "2030-07-01T00:00:00Z", endsAt: "2030-07-02T00:00:00Z", visibility: "public", status: "published",
  soldOut: false, canManage: false, myTicket: null, tiers: [], coverUrl: null, updatedAt: "2030-01-01T00:00:00.000Z", ...over,
});
const ticket = (over: Partial<MyTicket> = {}): MyTicket => ({ tierId: "t1", status: "confirmed", pricePaidCents: 0, canCancel: true, ...over });

describe("tierAction", () => {
  it("free tier: Get ticket", () => expect(tierAction(event(), tier(), NOW)).toEqual({ kind: "buy", label: "Get ticket" }));
  it("paid tier: Reserve with the price", () => {
    const a = tierAction(event(), tier({ priceCents: 15000 }), NOW);
    expect(a).toEqual({ kind: "buy", label: "Reserve for \u20B1150" });
  });
  it("sold out / none free / not available to this viewer", () => {
    expect(tierAction(event(), tier({ soldOut: true }), NOW)).toEqual({ kind: "none", reason: "Sold out" });
    expect(tierAction(event(), tier({ available: 0 }), NOW)).toEqual({ kind: "none", reason: "None free right now" });
    expect(tierAction(event(), tier({ priceCents: null }), NOW)).toEqual({ kind: "none", reason: "Not available to you" });
  });
  it("an event that has started is closed", () => {
    expect(tierAction(event({ startsAt: "2030-06-01T00:00:00Z" }), tier(), NOW).kind).toBe("none");
  });
  it("a recalled event shows no button and no reason (the banner explains)", () => {
    expect(tierAction(event({ status: "recalled" }), tier(), NOW)).toEqual({ kind: "none", reason: null });
  });
  it("the tier you hold is yours; other tiers offer nothing", () => {
    const ev = event({ myTicket: ticket({ status: "held" }) });
    expect(tierAction(ev, tier({ tierId: "t1" }), NOW)).toEqual({ kind: "yours" });
    expect(tierAction(ev, tier({ tierId: "t2" }), NOW)).toEqual({ kind: "none", reason: null });
  });
  it("a cancelled or refunded ticket does not block a new purchase", () => {
    expect(tierAction(event({ myTicket: ticket({ status: "cancelled" }) }), tier(), NOW).kind).toBe("buy");
    expect(tierAction(event({ myTicket: ticket({ status: "refunded" }) }), tier(), NOW).kind).toBe("buy");
  });
});

describe("isActiveTicket", () => {
  it("held, confirmed and refund_pending block; null, cancelled and refunded do not", () => {
    expect(isActiveTicket(ticket({ status: "held" }))).toBe(true);
    expect(isActiveTicket(ticket({ status: "confirmed" }))).toBe(true);
    expect(isActiveTicket(ticket({ status: "refund_pending" }))).toBe(true);
    expect(isActiveTicket(ticket({ status: "cancelled" }))).toBe(false);
    expect(isActiveTicket(ticket({ status: "refunded" }))).toBe(false);
    expect(isActiveTicket(null)).toBe(false);
  });
});

describe("hold countdown", () => {
  it("msLeft counts down and never goes below 0", () => {
    expect(msLeft("2030-06-15T12:10:00Z", NOW)).toBe(600_000);
    expect(msLeft("2030-06-15T11:00:00Z", NOW)).toBe(0);
  });
  it("formatCountdown shows m:ss", () => {
    expect(formatCountdown(900_000)).toBe("15:00");
    expect(formatCountdown(899_500)).toBe("15:00"); // rounds up: no "14:60"
    expect(formatCountdown(65_000)).toBe("1:05");
    expect(formatCountdown(0)).toBe("0:00");
  });
});

describe("labels", () => {
  it("status labels and tones", () => {
    expect(ticketStatusLabel("held")).toBe("Awaiting payment");
    expect(ticketStatusLabel("refund_pending")).toBe("Refund pending");
    expect(ticketStatusTone("confirmed")).toBe("success");
    expect(ticketStatusTone("held")).toBe("warning");
    expect(ticketStatusTone("cancelled")).toBe("neutral");
  });
  it("cancel wording depends on the status", () => {
    expect(cancelLabel({ status: "held", pricePaidCents: 15000 })).toBe("Release hold");
    expect(cancelLabel({ status: "confirmed", pricePaidCents: 0 })).toBe("Cancel ticket");
    expect(cancelLabel({ status: "confirmed", pricePaidCents: 15000 })).toBe("Cancel and refund");
  });
  it("the cancel dialog: a hold costs nothing, a paid ticket names its refund as PHP 150.00 and is red", () => {
    expect(cancelDialog({ status: "held", pricePaidCents: 15000 })).toEqual({
      title: "Release your hold?",
      body: "You have not paid yet, so nothing is charged. The ticket goes back on sale.",
      danger: false,
    });
    expect(cancelDialog({ status: "confirmed", pricePaidCents: 15000 })).toEqual({
      title: "Cancel your ticket?",
      body: "You get PHP 150.00 back. The refund goes to the payment method you used and can take a few days to arrive. The ticket goes back on sale.",
      danger: true,
    });
    const free = cancelDialog({ status: "confirmed", pricePaidCents: 0 });
    expect(free.danger).toBe(true);
    expect(free.body).not.toContain("PHP");
  });
});

describe("coming back from PayMongo", () => {
  it("reads ?checkout= and ignores anything else", () => {
    expect(checkoutReturn("?checkout=success")).toBe("success");
    expect(checkoutReturn("?x=1&checkout=cancelled")).toBe("cancelled");
    expect(checkoutReturn("?checkout=hacked")).toBeNull();
    expect(checkoutReturn("")).toBeNull();
  });
  it("pay button text", () => {
    expect(payLabel(15000, false)).toBe("Pay \u20B1150");
    expect(payLabel(15000, true)).toBe("Opening payment...");
  });
  it("a success return: confirmed = green, still held = waiting, no ticket = do not pay again", () => {
    expect(checkoutNotice("success", ticket({ status: "confirmed" }))).toMatchObject({ tone: "success" });
    expect(checkoutNotice("success", ticket({ status: "held" }))?.text).toContain("Confirming");
    for (const t of [null, ticket({ status: "cancelled" })]) {
      expect(checkoutNotice("success", t)?.text).toContain("do not pay again");
    }
  });
  it("a cancelled return only speaks while the hold is alive; no return says nothing", () => {
    expect(checkoutNotice("cancelled", ticket({ status: "held" }))?.text).toContain("still on hold");
    expect(checkoutNotice("cancelled", null)).toBeNull();
    expect(checkoutNotice(null, ticket({ status: "held" }))).toBeNull();
  });
});

describe("refundNote", () => {
  const paid = (over: Record<string, unknown> = {}) => ({ status: "confirmed" as const, pricePaidCents: 15000, canCancel: true, refundableUntil: "2030-01-05T00:00:00.000Z", ...over });
  it("says until when a paid ticket can be refunded", () => {
    expect(refundNote(paid())).toContain("full refund until");
  });
  it("explains why a paid ticket cannot be", () => {
    expect(refundNote(paid({ canCancel: false, refundableUntil: undefined }))).toBe("This ticket is not refundable.");
    expect(refundNote(paid({ canCancel: false }))).toBe("Refunds are closed for this ticket.");
  });
  it("says nothing about holds, free tickets or tickets already in a refund", () => {
    expect(refundNote(paid({ status: "held" }))).toBeNull();
    expect(refundNote(paid({ pricePaidCents: 0 }))).toBeNull();
    expect(refundNote(paid({ status: "refund_pending" }))).toBeNull();
  });
});

describe("hasQrCode", () => {
  it("only a confirmed ticket of a published event shows a QR code", () => {
    expect(hasQrCode("confirmed", "published")).toBe(true);
    for (const status of ["held", "cancelled", "refund_pending", "refunded"] as const) expect(hasQrCode(status, "published"), status).toBe(false);
    for (const eventStatus of ["draft", "recalled", null] as const) expect(hasQrCode("confirmed", eventStatus), String(eventStatus)).toBe(false);
  });

  it("a ticket that was already checked in shows no QR code any more", () => {
    expect(hasQrCode("confirmed", "published", "2030-06-15T12:30:00.000Z")).toBe(false);
    expect(hasQrCode("confirmed", "published", undefined)).toBe(true);
  });
});

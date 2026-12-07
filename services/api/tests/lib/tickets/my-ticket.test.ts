import { describe, expect, it } from "vitest";
import { toMyTicket } from "../../../src/lib/tickets/my-ticket";

const NOW = "2030-06-15T12:00:00.000Z";
const event = { status: "published", startsAt: "2030-07-01T00:00:00.000Z" };
const base = { eventId: "e1", tierId: "t1", pricePaidCents: 0 };

describe("toMyTicket", () => {
  it("no ticket record = null", () => {
    expect(toMyTicket(undefined, event, NOW)).toBeNull();
  });

  it("an expired hold is hidden (null)", () => {
    expect(toMyTicket({ ...base, status: "held", pricePaidCents: 5000, holdExpiresAt: "2030-06-15T11:00:00.000Z" }, event, NOW)).toBeNull();
  });

  it("a live hold shows its expiry and can be released", () => {
    expect(toMyTicket({ ...base, status: "held", pricePaidCents: 5000, holdExpiresAt: "2030-06-15T12:10:00.000Z", refundableUntil: "2030-06-20T00:00:00.000Z" }, event, NOW)).toEqual({
      tierId: "t1",
      status: "held",
      pricePaidCents: 5000,
      holdExpiresAt: "2030-06-15T12:10:00.000Z",
      refundableUntil: "2030-06-20T00:00:00.000Z",
      canCancel: true,
    });
  });

  it("a confirmed free ticket of a future published event can be cancelled", () => {
    expect(toMyTicket({ ...base, status: "confirmed" }, event, NOW)).toEqual({ tierId: "t1", status: "confirmed", pricePaidCents: 0, canCancel: true });
  });

  it("a confirmed PAID ticket cannot be cancelled yet", () => {
    expect(toMyTicket({ ...base, status: "confirmed", pricePaidCents: 5000 }, event, NOW)?.canCancel).toBe(false);
  });

  it("a confirmed free ticket of a started event cannot be cancelled", () => {
    expect(toMyTicket({ ...base, status: "confirmed" }, { ...event, startsAt: "2030-06-01T00:00:00.000Z" }, NOW)?.canCancel).toBe(false);
  });

  it("a cancelled ticket is returned (with cancelledAt) and cannot be cancelled again", () => {
    expect(toMyTicket({ ...base, status: "cancelled", cancelledAt: "2030-06-10T00:00:00.000Z" }, event, NOW)).toEqual({
      tierId: "t1",
      status: "cancelled",
      pricePaidCents: 0,
      cancelledAt: "2030-06-10T00:00:00.000Z",
      canCancel: false,
    });
  });

  it("a refund_pending ticket is returned and cannot be cancelled", () => {
    const row = toMyTicket({ ...base, status: "refund_pending", pricePaidCents: 5000 }, { ...event, status: "recalled" }, NOW);
    expect(row?.status).toBe("refund_pending");
    expect(row?.canCancel).toBe(false);
  });

  it("a checked-in ticket shows when, and can no longer be cancelled", () => {
    expect(toMyTicket({ ...base, status: "confirmed", checkedInAt: "2030-06-15T11:00:00.000Z" }, event, NOW)).toEqual({
      tierId: "t1",
      status: "confirmed",
      pricePaidCents: 0,
      checkedInAt: "2030-06-15T11:00:00.000Z",
      canCancel: false,
    });
  });
});

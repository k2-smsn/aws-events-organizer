import { describe, expect, it } from "vitest";
import { isVisibleTicket, toTicketRow } from "../../../src/lib/tickets/ticket-view";

const NOW = "2030-01-01T00:00:00.000Z";
const event = {
  eventId: "e1", title: "Orientation", location: "Baguio", endsAt: "2030-02-02T00:00:00.000Z", status: "published",
  startsAt: "2030-02-01T00:00:00.000Z", tierSummary: [{ tierId: "t1", name: "Early" }, { tierId: "t2", name: "Regular" }],
};
const base = { eventId: "e1", orgId: "o1", tierId: "t2", startsAt: "2030-02-01T00:00:00.000Z", createdAt: "2029-12-31T00:00:00.000Z" };

describe("isVisibleTicket", () => {
  it("shows every ticket except an expired hold", () => {
    expect(isVisibleTicket({ status: "confirmed" }, NOW)).toBe(true);
    expect(isVisibleTicket({ status: "cancelled" }, NOW)).toBe(true);
    expect(isVisibleTicket({ status: "refunded" }, NOW)).toBe(true);
    expect(isVisibleTicket({ status: "held", holdExpiresAt: "2030-01-01T00:10:00.000Z" }, NOW)).toBe(true);
    expect(isVisibleTicket({ status: "held", holdExpiresAt: "2029-12-31T23:59:59.000Z" }, NOW)).toBe(false);
  });
});

describe("toTicketRow", () => {
  it("a live hold: amount due, expiry, tier name from the event, cancellable", () => {
    const row = toTicketRow({ ...base, status: "held", pricePaidCents: 10000, holdExpiresAt: "2030-01-01T00:10:00.000Z", refundableUntil: "2030-01-29T00:00:00.000Z" }, event, "Robotics Club", NOW);
    expect(row).toMatchObject({
      eventId: "e1", orgName: "Robotics Club", title: "Orientation", location: "Baguio", eventStatus: "published",
      tierId: "t2", tierName: "Regular", status: "held", pricePaidCents: 10000,
      holdExpiresAt: "2030-01-01T00:10:00.000Z", refundableUntil: "2030-01-29T00:00:00.000Z", canCancel: true,
    });
    expect(row).not.toHaveProperty("confirmedAt");
  });

  it("a confirmed free ticket is cancellable; a confirmed paid one is not", () => {
    expect(toTicketRow({ ...base, status: "confirmed", pricePaidCents: 0, confirmedAt: "2029-12-31T00:00:00.000Z" }, event, null, NOW)).toMatchObject({ canCancel: true, confirmedAt: "2029-12-31T00:00:00.000Z", orgName: null });
    expect(toTicketRow({ ...base, status: "confirmed", pricePaidCents: 500 }, event, null, NOW).canCancel).toBe(false);
  });

  it("a cancelled ticket keeps its record: status, cancelledAt, not cancellable; no holdExpiresAt", () => {
    const row = toTicketRow({ ...base, status: "cancelled", pricePaidCents: 0, cancelledAt: "2030-01-01T00:00:00.000Z" }, event, null, NOW);
    expect(row).toMatchObject({ status: "cancelled", cancelledAt: "2030-01-01T00:00:00.000Z", canCancel: false });
    expect(row).not.toHaveProperty("holdExpiresAt");
  });

  it("a recalled event shows through the live event status", () => {
    expect(toTicketRow({ ...base, status: "confirmed", pricePaidCents: 0 }, { ...event, status: "recalled" }, null, NOW)).toMatchObject({ eventStatus: "recalled", canCancel: false });
  });

  it("missing event or unknown tier: null fields instead of a failure", () => {
    expect(toTicketRow({ ...base, status: "cancelled", pricePaidCents: 0 }, undefined, null, NOW)).toMatchObject({ title: null, location: null, endsAt: null, eventStatus: null, tierName: null, startsAt: base.startsAt });
    expect(toTicketRow({ ...base, tierId: "gone", status: "cancelled", pricePaidCents: 0 }, event, null, NOW).tierName).toBeNull();
  });

  it("a checked-in ticket shows when it was used and is not cancellable; others have no checkedInAt", () => {
    const used = toTicketRow({ ...base, status: "confirmed", pricePaidCents: 0, checkedInAt: "2030-01-01T00:00:00.000Z" }, event, null, NOW);
    expect(used).toMatchObject({ status: "confirmed", checkedInAt: "2030-01-01T00:00:00.000Z", canCancel: false });
    expect(toTicketRow({ ...base, status: "confirmed", pricePaidCents: 0 }, event, null, NOW)).not.toHaveProperty("checkedInAt");
  });
});

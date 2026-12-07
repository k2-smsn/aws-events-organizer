import { describe, expect, it } from "vitest";
import { planTicketQr } from "../../../src/lib/tickets/ticket-qr";

const ticket = { status: "confirmed", createdAt: "2030-06-15T12:00:00.123Z" };
const event = { status: "published" };

describe("planTicketQr", () => {
  it("a confirmed ticket of a published event has a code, stamped with its purchase time", () => {
    expect(planTicketQr(ticket, event)).toEqual({ ok: true, createdAtMs: Date.parse("2030-06-15T12:00:00.123Z") });
  });

  it("no ticket or no event = 404", () => {
    expect(planTicketQr(undefined, event)).toEqual({ ok: false, status: 404, error: "Ticket not found" });
    expect(planTicketQr(ticket, undefined)).toEqual({ ok: false, status: 404, error: "Event not found" });
  });

  it("any ticket that is not confirmed has no code (a refund_pending ticket still looks paid, but never gets one)", () => {
    for (const status of ["held", "cancelled", "refund_pending", "refunded", "weird", undefined]) {
      expect(planTicketQr({ ...ticket, status }, event), String(status)).toEqual({ ok: false, status: 409, error: "Only a confirmed ticket has a QR code" });
    }
  });

  it("a ticket that was already checked in has no code any more", () => {
    expect(planTicketQr({ ...ticket, checkedInAt: "2030-06-15T12:30:00.000Z" }, event)).toEqual({ ok: false, status: 409, error: "This ticket was already used to check in" });
  });

  it("a draft or recalled event has no codes", () => {
    for (const status of ["draft", "recalled", undefined]) {
      expect(planTicketQr(ticket, { status }), String(status)).toMatchObject({ ok: false, status: 409 });
    }
  });

  it("a ticket without a readable purchase time has no code", () => {
    for (const createdAt of [undefined, "", "not a date", 5]) {
      expect(planTicketQr({ ...ticket, createdAt }, event), String(createdAt)).toEqual({ ok: false, status: 409, error: "This ticket has no QR code" });
    }
  });
});

import { describe, expect, it } from "vitest";
import { amountText, causeText, purposeText, reasonText } from "../src/lib/org-money";

describe("amountText", () => {
  it("money in and a failed refund (kept) read +, a refund reads -", () => {
    expect(amountText({ flow: "in", amountCents: 15000 })).toBe("+ PHP 150.00");
    expect(amountText({ flow: "out", amountCents: 15000 })).toBe("- PHP 150.00");
    expect(amountText({ flow: "reversed", amountCents: 15000 })).toBe("+ PHP 150.00");
  });
});

describe("purposeText", () => {
  it("names the event's ticket, the fee, or a plain ticket when the title is unknown", () => {
    expect(purposeText({ purpose: "ticket", eventTitle: "Open Lab" })).toBe("Open Lab ticket");
    expect(purposeText({ purpose: "membership", eventTitle: null })).toBe("Membership fee");
    expect(purposeText({ purpose: "ticket", eventTitle: null })).toBe("Ticket");
  });
});

describe("reasonText and causeText", () => {
  it("each known reason in words; an unknown one as it is; none = null", () => {
    expect(reasonText("student_cancel")).toBe("ticket cancelled");
    expect(reasonText("membership_refund")).toBe("fee refund asked");
    expect(reasonText("member_removed")).toBe("member removed");
    expect(reasonText("event_recalled")).toBe("event recalled");
    expect(reasonText("no_hold")).toBe("paid after the hold ended");
    expect(reasonText("event_not_published")).toBe("event no longer on sale");
    expect(reasonText("something_new")).toBe("something_new");
    expect(reasonText(null)).toBeNull();
  });
  it("a plain sale has no cause; a refund gives its reason", () => {
    expect(causeText({ flow: "in", reason: null })).toBeNull();
    expect(causeText({ flow: "out", reason: "student_cancel" })).toBe("ticket cancelled");
  });
  it("money that came in with a reason says it is refunded in full", () => expect(causeText({ flow: "in", reason: "no_hold" })).toBe("paid after the hold ended: refunded in full"));
  it("a reversed line says the refund failed and the money stayed", () => expect(causeText({ flow: "reversed", reason: "student_cancel" })).toBe("refund failed, money kept"));
});

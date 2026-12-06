import { describe, expect, it } from "vitest";
import { changeLines, detailLines, fieldLabel, valueText } from "../src/lib/activity";

describe("fieldLabel", () => {
  it("names known fields in words", () => {
    expect(fieldLabel("membershipFeeCents")).toBe("Membership fee");
    expect(fieldLabel("applicationsCloseAt")).toBe("Applications close");
  });
  it("a tier's field reads '<tier>: <field>'", () => {
    expect(fieldLabel("General.priceCents")).toBe("General: price");
    expect(fieldLabel("VIP.memberPriceCents")).toBe("VIP: member price");
  });
  it("a tier name with a dot keeps its dot (only the last one splits)", () => expect(fieldLabel("Day 1.5.capacity")).toBe("Day 1.5: capacity"));
  it("an unknown name is shown as it is", () => {
    expect(fieldLabel("somethingNew")).toBe("somethingNew");
    expect(fieldLabel("General.somethingNew")).toBe("General: somethingnew");
  });
});

describe("valueText", () => {
  it("nothing reads (none); true/false read Yes/No; numbers as they are", () => {
    expect(valueText("description", null)).toBe("(none)");
    expect(valueText("description", "")).toBe("(none)");
    expect(valueText("x", true)).toBe("Yes");
    expect(valueText("x", false)).toBe("No");
    expect(valueText("capacity", 50)).toBe("50");
  });
  it("a time reads in Philippine time", () => expect(valueText("startsAt", "2026-12-05T10:30:00.000Z")).toBe("Dec 5, 2026, 6:30 PM PHT"));
  it("money already formatted by the API stays as it is", () => expect(valueText("membershipFeeCents", "PHP 150.00")).toBe("PHP 150.00"));
  it("a stored refund policy reads as a sentence", () => {
    expect(valueText("refundPolicy", '{"type":"none"}')).toBe("No refunds");
    expect(valueText("refundPolicy", '{"type":"until-days-before","days":2}')).toBe("Refundable until 2 days before the event");
  });
  it("visibility reads as a sentence, also on a tier-style name", () => {
    expect(valueText("visibility", "members")).toBe("Members only");
    expect(valueText("visibility", "both")).toBe("Open to everyone, member prices for members");
  });
  it("an early bird reads its end and prices", () =>
    expect(valueText("VIP.earlyBird", '{"until":"2026-12-05T10:30:00.000Z","memberPriceCents":10000,"nonMemberPriceCents":12000}')).toBe(
      "until Dec 5, 2026, 6:30 PM PHT: members PHP 100.00, others PHP 120.00",
    ));
  it("broken or unknown JSON stays as it is", () => {
    expect(valueText("refundPolicy", "{oops")).toBe("{oops");
    expect(valueText("refundPolicy", '{"type":"weird"}')).toBe('{"type":"weird"}');
  });
  it("plain text that only starts like a date but is not one stays as it is", () => expect(valueText("title", "2026-99-99T99:99 party")).toBe("2026-99-99T99:99 party"));
});

describe("changeLines and detailLines", () => {
  it("turn fields into words and hide ids (the sentence already names who or what)", () => {
    expect(
      changeLines([
        { field: "membershipFeeCents", from: "PHP 100.00", to: "PHP 150.00" },
        { field: "termId", from: null, to: "t2" },
        { field: "roleId", from: null, to: "r1" },
      ]),
    ).toEqual([{ label: "Membership fee", from: "PHP 100.00", to: "PHP 150.00" }]);
    expect(detailLines({ reason: "The room flooded.", refundedPaymentId: "p1", tiers: 2 })).toEqual([
      { label: "Reason", value: "The room flooded." },
      { label: "Tiers", value: "2" },
    ]);
  });
  it("nothing in, nothing out", () => {
    expect(changeLines([])).toEqual([]);
    expect(detailLines({})).toEqual([]);
  });
});

describe("permissions", () => {
  it("a role's stored permission ids read as their labels; an unknown id stays", () =>
    expect(valueText("permissions", "logs.view, events.checkin, new.thing")).toBe("View activity log, Check in attendees, new.thing"));
});

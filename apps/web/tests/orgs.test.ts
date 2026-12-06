import { describe, expect, it } from "vitest";
import type { Membership } from "../src/api/types";
import { applyLabel, applyState, feeText, inactiveText, isInactive, mayApply, membershipFeeNote, membershipFor, membershipReturnNotice, notActive, notActiveBadge, payFeeLabel, renewLabel, windowText } from "../src/lib/orgs";

const NOW = "2030-06-15T00:00:00.000Z";

describe("applyState", () => {
  it("no dates = open", () => expect(applyState({ applicationsOpenAt: null, applicationsCloseAt: null }, NOW)).toBe("open"));
  it("before the open date = not-open-yet", () => expect(applyState({ applicationsOpenAt: "2030-07-01T00:00:00.000Z", applicationsCloseAt: null }, NOW)).toBe("not-open-yet"));
  it("at or after the close date = closed", () => {
    expect(applyState({ applicationsOpenAt: null, applicationsCloseAt: NOW }, NOW)).toBe("closed");
    expect(applyState({ applicationsOpenAt: null, applicationsCloseAt: "2030-01-01T00:00:00.000Z" }, NOW)).toBe("closed");
  });
  it("inside the window = open", () => {
    expect(applyState({ applicationsOpenAt: "2030-01-01T00:00:00.000Z", applicationsCloseAt: "2030-12-31T00:00:00.000Z" }, NOW)).toBe("open");
  });
});

describe("windowText", () => {
  it("closed and unbounded cases", () => {
    expect(windowText({ applicationsOpenAt: null, applicationsCloseAt: "2030-01-01T00:00:00.000Z" }, "closed")).toBe("Applications are closed");
    expect(windowText({ applicationsOpenAt: null, applicationsCloseAt: null }, "open")).toBeNull();
  });
});

describe("an inactive org (Step 12d)", () => {
  it("isInactive only for the status inactive", () => {
    expect(isInactive({ status: "inactive" })).toBe(true);
    expect(isInactive({ status: "active" })).toBe(false);
  });
  it("the banner gives the reason when there is one", () => {
    expect(inactiveText({ deactivateReason: "The org has closed." })).toBe(
      "This organization is inactive. Nothing can be changed until the admin reactivates it. Reason: The org has closed."
    );
    expect(inactiveText({ deactivateReason: null })).toBe("This organization is inactive. Nothing can be changed until the admin reactivates it.");
  });
});

describe("membershipFor", () => {
  const m = (orgId: string): Membership => ({ orgId, orgName: "X", status: "approved", appliedAt: NOW, decidedAt: null, roleId: null, roleTitle: null, isDirector: false, permissions: [], expiresAt: null, active: true, feeCents: null, termEndsAt: null, canPay: false, canRenew: false, orgActive: true });
  it("finds the membership of an org, or undefined", () => {
    expect(membershipFor([m("a"), m("b")], "b")?.orgId).toBe("b");
    expect(membershipFor([m("a")], "z")).toBeUndefined();
  });
});

describe("membership fees", () => {
  const member = (over: Record<string, unknown> = {}) =>
    ({ status: "approved", active: true, expiresAt: "2030-06-01T00:00:00.000Z", canPay: false, canRenew: false, feeCents: 25000, termEndsAt: "2030-06-01T00:00:00.000Z", ...over }) as never;

  it("feeText shows the fee and until when, and nothing for a free org", () => {
    expect(feeText({ membershipFeeCents: 25000, membershipExpiresAt: "2030-06-01T00:00:00.000Z" })).toContain("fee \u20B1250, valid until");
    expect(feeText({ membershipFeeCents: 25000, membershipExpiresAt: null })).toBe("Membership fee \u20B1250");
    expect(feeText({ membershipFeeCents: null, membershipExpiresAt: null })).toBeNull();
  });
  it("in an inactive org an approved member's badge says so and no fee note shows (the banner explains)", () => {
    expect(notActiveBadge(member({ active: false, orgActive: false }))).toBe("Org inactive");
    expect(membershipFeeNote(member({ active: false, orgActive: false }))).toBeNull();
    expect(notActiveBadge(member({ active: false, orgActive: true }))).toBe("Membership ended");
  });
  it("notActive: an approved member who is not active; the badge says why", () => {
    expect(notActive(member({ active: false }))).toBe(true);
    expect(notActive(member())).toBe(false);
    expect(notActive(member({ status: "pending", active: false }))).toBe(false);
    expect(notActiveBadge(member({ active: false, canPay: true }))).toBe("Membership fee due");
    expect(notActiveBadge(member({ active: false, canRenew: true }))).toBe("Membership ended");
    expect(notActiveBadge(member({ active: false }))).toBe("Membership ended");
  });
  it("the note: pay now, renew, ended until the next term, paid up until, member until, or nothing", () => {
    expect(membershipFeeNote(member({ active: false, canPay: true }))).toContain("Pay the membership fee");
    expect(membershipFeeNote(member({ active: false, canRenew: true }))).toBe("Your membership has ended. Renew it to become an active member again.");
    expect(membershipFeeNote(member({ active: false }))).toContain("not opened the next term");
    expect(membershipFeeNote(member())).toContain("Paid up until");
    expect(membershipFeeNote(member({ expiresAt: null }))).toContain("Member until"); // a free term with an end date
    expect(membershipFeeNote(member({ expiresAt: null, termEndsAt: null }))).toBeNull(); // no terms at all
    expect(membershipFeeNote(member({ status: "pending", active: false }))).toBeNull();
  });
  it("the Renew button: only when the server allows it, with busy text", () => {
    expect(renewLabel(member({ active: false, canRenew: true }), false)).toBe("Renew membership");
    expect(renewLabel(member({ active: false, canRenew: true }), true)).toBe("Renewing...");
    expect(renewLabel(member({ active: false }), false)).toBeNull();
  });
  it("the button: pay when due, renew when active but renewable, busy text, none when nothing to pay", () => {
    expect(payFeeLabel(member({ active: false, canPay: true }), false)).toBe("Pay \u20B1250 membership fee");
    expect(payFeeLabel(member({ canPay: true }), false)).toBe("Renew for \u20B1250");
    expect(payFeeLabel(member({ active: false, canPay: true }), true)).toBe("Opening payment...");
    expect(payFeeLabel(member(), false)).toBeNull();
    expect(payFeeLabel(member({ canPay: true, feeCents: null }), false)).toBeNull();
  });
  it("the return notice: waiting while a fee can still be paid, done otherwise, cancelled, none", () => {
    expect(membershipReturnNotice("success", [{ canPay: true }])?.text).toContain("Confirming");
    expect(membershipReturnNotice("success", [{ canPay: false }])).toMatchObject({ tone: "success" });
    expect(membershipReturnNotice("cancelled", [])?.text).toContain("not been charged");
    expect(membershipReturnNotice(null, [{ canPay: true }])).toBeNull();
  });
});

describe("mayApply and applyLabel (Step 12c: a removed member may apply again)", () => {
  it("a visitor, a declined and a removed student may apply; a pending or approved one may not", () => {
    expect(mayApply(undefined)).toBe(true);
    expect(mayApply({ status: "rejected" })).toBe(true);
    expect(mayApply({ status: "removed" })).toBe(true);
    expect(mayApply({ status: "pending" })).toBe(false);
    expect(mayApply({ status: "approved" })).toBe(false);
  });
  it("the button says Apply again after a decline or a removal", () => {
    expect(applyLabel(undefined, false)).toBe("Apply to join");
    expect(applyLabel({ status: "removed" }, false)).toBe("Apply again");
    expect(applyLabel({ status: "rejected" }, false)).toBe("Apply again");
    expect(applyLabel({ status: "removed" }, true)).toBe("Applying...");
  });
});

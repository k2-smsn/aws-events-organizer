import { describe, expect, it } from "vitest";
import { activeOrgIds, feeOf, feePaid, isActiveMember, paidUntil, renewRefusal, termRunning, termToJoin } from "../../../src/lib/membership/membership";

const NOW = "2030-01-01T00:10:00.000Z";
const TERM_END = "2030-06-01T00:00:00.000Z";
const PAST = "2029-12-31T00:00:00.000Z";
const freeOrg = (over: Record<string, unknown> = {}) => ({ orgId: "o1", status: "active", termId: "t2", membershipExpiresAt: TERM_END, ...over });
const feeOrg = (over: Record<string, unknown> = {}) => freeOrg({ membershipFeeCents: 25000, ...over });
const member = (over: Record<string, unknown> = {}) => ({ orgId: "o1", status: "approved", ...over });

describe("feeOf", () => {
  it("is the fee in centavos, or 0 when it is missing or not a number", () => {
    expect(feeOf(feeOrg())).toBe(25000);
    expect(feeOf(freeOrg())).toBe(0);
    expect(feeOf(freeOrg({ membershipFeeCents: "25000" }))).toBe(0);
  });
});

describe("termRunning", () => {
  it("runs with no end date or an end still ahead; a term that ends exactly now has ended", () => {
    expect(termRunning(freeOrg({ membershipExpiresAt: undefined }), NOW)).toBe(true);
    expect(termRunning(freeOrg(), NOW)).toBe(true);
    expect(termRunning(freeOrg({ membershipExpiresAt: NOW }), NOW)).toBe(false);
    expect(termRunning(freeOrg({ membershipExpiresAt: PAST }), NOW)).toBe(false);
  });
});

describe("isActiveMember", () => {
  it("12d: nobody is an active member of an inactive org, with or without terms, paid or not", () => {
    expect(isActiveMember(member({ joinedTermId: "t2" }), freeOrg({ status: "inactive" }), NOW)).toBe(false);
    expect(isActiveMember(member({ joinedTermId: "t2", paidTermId: "t2" }), feeOrg({ status: "inactive" }), NOW)).toBe(false);
    expect(isActiveMember(member(), { orgId: "o1", status: "inactive" }, NOW)).toBe(false);
    expect(isActiveMember(member(), { orgId: "o1", status: "active" }, NOW)).toBe(true);
    expect(activeOrgIds([member({ joinedTermId: "t2" })], new Map([["o1", freeOrg({ status: "inactive" })]]), NOW)).toEqual(new Set());
  });

  it("needs a member, an org and the approved status", () => {
    expect(isActiveMember(undefined, freeOrg(), NOW)).toBe(false);
    expect(isActiveMember(member({ joinedTermId: "t2" }), null, NOW)).toBe(false);
    for (const status of ["pending", "rejected", "removed"]) {
      expect(isActiveMember(member({ status, joinedTermId: "t2" }), freeOrg(), NOW)).toBe(false);
    }
  });
  it("an org with no end date has no terms: every approved member counts, joined or not", () => {
    expect(isActiveMember(member(), freeOrg({ termId: undefined, membershipExpiresAt: undefined }), NOW)).toBe(true);
  });
  it("a free term counts only the members who joined it (nobody is carried into a new term)", () => {
    expect(isActiveMember(member({ joinedTermId: "t2" }), freeOrg(), NOW)).toBe(true);
    expect(isActiveMember(member({ joinedTermId: "t1" }), freeOrg(), NOW)).toBe(false);
    expect(isActiveMember(member(), freeOrg(), NOW)).toBe(false);
  });
  it("a term with a fee counts only the members who joined AND paid it (a payment for an older term does not count)", () => {
    expect(isActiveMember(member({ joinedTermId: "t2", paidTermId: "t2" }), feeOrg(), NOW)).toBe(true);
    expect(isActiveMember(member({ joinedTermId: "t2" }), feeOrg(), NOW)).toBe(false);
    expect(isActiveMember(member({ joinedTermId: "t2", paidTermId: "t1" }), feeOrg(), NOW)).toBe(false);
  });
  it("a fee dropped mid-term makes everyone who joined active; a fee added makes only the payers active", () => {
    const joinedUnpaid = member({ joinedTermId: "t2" });
    expect(isActiveMember(joinedUnpaid, feeOrg({ membershipFeeCents: 0 }), NOW)).toBe(true);
    expect(isActiveMember(joinedUnpaid, feeOrg(), NOW)).toBe(false);
  });
  it("nobody is active once the term has ended, paid or not", () => {
    expect(isActiveMember(member({ joinedTermId: "t2", paidTermId: "t2" }), feeOrg({ membershipExpiresAt: PAST }), NOW)).toBe(false);
    expect(isActiveMember(member({ joinedTermId: "t2" }), freeOrg({ membershipExpiresAt: NOW }), NOW)).toBe(false);
  });
  it("an org with an end date but no termId (set before 12a) counts nobody until its date is saved again", () => {
    expect(isActiveMember(member({ joinedTermId: "t2" }), freeOrg({ termId: undefined }), NOW)).toBe(false);
  });
});

describe("12e: a fee refund ends the paid membership when it is ASKED for", () => {
  it("a member who asked for their fee back is not active and not paid up, though paidTermId is still set", () => {
    const asked = member({ joinedTermId: "t2", paidTermId: "t2", refundRequestedAt: NOW });
    expect(isActiveMember(member({ joinedTermId: "t2", paidTermId: "t2" }), feeOrg(), NOW)).toBe(true);
    expect(isActiveMember(asked, feeOrg(), NOW)).toBe(false);
    expect(paidUntil(asked, feeOrg())).toBeNull();
    expect(feePaid(asked, feeOrg())).toBe(false);
  });
  it("in a free term a leftover request changes nothing (no fee to be paid up for)", () => {
    expect(isActiveMember(member({ joinedTermId: "t2", refundRequestedAt: NOW }), freeOrg(), NOW)).toBe(true);
  });
});

describe("paidUntil", () => {
  it("is the term end only for a member who paid the current term of an org with a fee", () => {
    expect(paidUntil(member({ paidTermId: "t2" }), feeOrg())).toBe(TERM_END);
    expect(paidUntil(member({ paidTermId: "t1" }), feeOrg())).toBeNull();
    expect(paidUntil(member({ paidTermId: "t2" }), freeOrg())).toBeNull();
    expect(paidUntil(member({ paidTermId: "t2" }), undefined)).toBeNull();
  });
});

describe("termToJoin", () => {
  it("is the running term, and none without a term, an end date, or after the end", () => {
    expect(termToJoin(freeOrg(), NOW)).toBe("t2");
    expect(termToJoin(freeOrg({ termId: undefined }), NOW)).toBeUndefined();
    expect(termToJoin(freeOrg({ membershipExpiresAt: undefined }), NOW)).toBeUndefined();
    expect(termToJoin(freeOrg({ membershipExpiresAt: PAST }), NOW)).toBeUndefined();
  });
});

describe("renewRefusal", () => {
  const last = member({ joinedTermId: "t1" });
  it("allows a member of an older term to join a running free term", () => {
    expect(renewRefusal(last, freeOrg(), NOW)).toBeNull();
    expect(renewRefusal(member(), freeOrg(), NOW)).toBeNull(); // approved before terms existed, so joined no term
  });
  it("refuses with the reason, checked in this order", () => {
    expect(renewRefusal(undefined, freeOrg(), NOW)).toEqual({ status: 404, error: "You are not a member of this org" });
    expect(renewRefusal(last, undefined, NOW)?.status).toBe(404);
    expect(renewRefusal(last, freeOrg({ status: "inactive" }), NOW)).toEqual({ status: 404, error: "Org not found" });
    expect(renewRefusal(member({ status: "pending" }), freeOrg(), NOW)?.error).toContain("not been approved");
    expect(renewRefusal(last, feeOrg(), NOW)?.error).toContain("pay it to renew");
    expect(renewRefusal(last, freeOrg({ membershipExpiresAt: PAST }), NOW)?.error).toContain("no open term");
    expect(renewRefusal(last, freeOrg({ membershipExpiresAt: undefined, termId: undefined }), NOW)?.error).toContain("no open term");
    expect(renewRefusal(member({ joinedTermId: "t2" }), freeOrg(), NOW)).toEqual({ status: 409, error: "You are already a member of the current term" });
  });
});

describe("activeOrgIds", () => {
  it("keeps the orgs where the member counts; a membership whose org is missing from the map does not count", () => {
    const members = [member({ joinedTermId: "t2" }), member({ orgId: "o2", joinedTermId: "t2" }), member({ orgId: "o3", joinedTermId: "t1" })];
    const orgs = new Map([
      ["o1", freeOrg()],
      ["o3", freeOrg({ orgId: "o3" })],
    ]);
    expect(activeOrgIds(members, orgs, NOW)).toEqual(new Set(["o1"]));
  });
});

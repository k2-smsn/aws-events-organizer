import { describe, expect, it } from "vitest";
import { deactivationRecallReason, isOrgInactive, ORG_INACTIVE_ERROR } from "../../../src/lib/orgs/org-status";

describe("isOrgInactive", () => {
  it("only the exact status 'inactive' freezes an org", () => {
    expect(isOrgInactive({ status: "inactive" })).toBe(true);
    expect(isOrgInactive({ status: "active" })).toBe(false);
    expect(isOrgInactive({})).toBe(false);
    expect(isOrgInactive(undefined)).toBe(false);
    expect(isOrgInactive(null)).toBe(false);
  });
});

describe("texts", () => {
  it("the 409 text and the reason the ticket holders read", () => {
    expect(ORG_INACTIVE_ERROR).toBe("This org is inactive");
    expect(deactivationRecallReason("Chess Club", "The org has closed.")).toBe("Chess Club was deactivated: The org has closed.");
  });
});

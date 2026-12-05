import { describe, expect, it } from "vitest";
import { deactivateConfirmText, deactivateReasonError, deactivateResultText, directorEmailError, directorResultText, EMPTY_ORG_FORM, newOrgBody } from "../src/lib/admin";

describe("newOrgBody", () => {
  it("a name alone is enough", () => expect(newOrgBody({ ...EMPTY_ORG_FORM, name: " Chess Club " })).toEqual({ ok: true, value: { name: "Chess Club", description: "" } }));
  it("dates are sent in UTC", () =>
    expect(newOrgBody({ name: "Chess Club", description: "Games.", opensAt: "2027-01-05T08:00", closesAt: "2027-01-31T17:00" })).toEqual({
      ok: true,
      value: { name: "Chess Club", description: "Games.", applicationsOpenAt: "2027-01-05T00:00:00.000Z", applicationsCloseAt: "2027-01-31T09:00:00.000Z" },
    }));
  it("refuses a short name", () => expect(newOrgBody({ ...EMPTY_ORG_FORM, name: "C" }).ok).toBe(false));
  it("refuses a close before the open", () =>
    expect(newOrgBody({ ...EMPTY_ORG_FORM, name: "Chess Club", opensAt: "2027-01-05T08:00", closesAt: "2027-01-05T08:00" })).toEqual({
      ok: false,
      error: "Applications must close after they open.",
    }));
  it("refuses a half-typed date", () => expect(newOrgBody({ ...EMPTY_ORG_FORM, name: "Chess Club", opensAt: "2027-01-05" }).ok).toBe(false));
});

describe("directorEmailError", () => {
  it("accepts an email", () => expect(directorEmailError(" officer1@example.com ")).toBeNull());
  it("refuses anything else", () => {
    for (const bad of ["", "officer1", "officer1@", "a b@example.com"]) expect(directorEmailError(bad)).not.toBeNull();
  });
});

describe("directorResultText", () => {
  it("changed", () => expect(directorResultText("ana@example.com", true)).toBe("ana@example.com is now the Director."));
  it("unchanged", () => expect(directorResultText("ana@example.com", false)).toBe("ana@example.com was already the Director."));
});

describe("deactivating an org (Step 12d)", () => {
  it("the reason: 5 to 500 characters once trimmed, like the API", () => {
    expect(deactivateReasonError("  The org has closed.  ")).toBeNull();
    expect(deactivateReasonError("  abcd ")).not.toBeNull();
    expect(deactivateReasonError("x".repeat(501))).toBe("The reason must be at most 500 characters.");
    expect(deactivateReasonError("x".repeat(500))).toBeNull();
  });
  it("the confirm says what happens to events and refunds", () => {
    expect(deactivateConfirmText("Chess Club")).toContain("Deactivate Chess Club?");
    expect(deactivateConfirmText("Chess Club")).toContain("refunded in full");
  });
  it("the result counts the recalled events and says when to press again", () => {
    expect(deactivateResultText("Chess Club", { recalled: 0, failed: 0 })).toBe("Chess Club is inactive. 0 upcoming events were recalled.");
    expect(deactivateResultText("Chess Club", { recalled: 1, failed: 0 })).toBe("Chess Club is inactive. 1 upcoming event was recalled.");
    expect(deactivateResultText("Chess Club", { recalled: 2, failed: 1 })).toBe(
      "Chess Club is inactive. 2 upcoming events were recalled. 1 could not be recalled yet: press Deactivate again to finish."
    );
  });
});

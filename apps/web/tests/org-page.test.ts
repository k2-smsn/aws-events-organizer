import { describe, expect, it } from "vitest";
import { actionError, canRemoveMember, declineConfirm, deleteRoleConfirm, orgTabs, removeConfirm, roleFormError, settingsChanges, settingsForm, tabOf } from "../src/lib/org-page";

const member = (permissions: string[], isDirector = false) => ({ status: "approved" as const, permissions, isDirector });

describe("orgTabs", () => {
  it("a visitor sees About and Events", () => expect(orgTabs(undefined)).toEqual(["about", "events"]));
  it("a pending applicant sees the same", () => expect(orgTabs({ status: "pending", permissions: [], isDirector: false })).toEqual(["about", "events"]));
  it("a plain member also sees the roster", () => expect(orgTabs(member([]))).toEqual(["about", "events", "members"]));
  it("a reviewer gets Applications, a settings editor gets Settings (both officers: Money too)", () => {
    expect(orgTabs(member(["members.review"]))).toEqual(["about", "events", "members", "applications", "money"]);
    expect(orgTabs(member(["org.settings.edit"]))).toEqual(["about", "events", "members", "money", "settings"]);
  });
  it("the Director gets every tab", () =>
    expect(orgTabs(member(["members.review", "logs.view", "org.settings.edit"], true))).toEqual(["about", "events", "members", "applications", "activity", "money", "settings", "roles"]));
  it("logs.view gets Activity; any permission gets Money (officers only, like the API)", () => {
    expect(orgTabs(member(["logs.view"]))).toEqual(["about", "events", "members", "activity", "money"]);
    expect(orgTabs(member(["events.checkin"]))).toEqual(["about", "events", "members", "money"]);
  });
  it("a plain member gets neither Activity nor Money", () => expect(orgTabs(member([]))).not.toContain("money"));
  it("a pending applicant with a stale permission list gets neither", () =>
    expect(orgTabs({ status: "pending", permissions: ["logs.view"], isDirector: false })).toEqual(["about", "events"]));
});

describe("tabOf", () => {
  it("keeps a tab the viewer has", () => expect(tabOf("members", ["about", "events", "members"])).toBe("members"));
  it("falls back to About for a tab the viewer lost", () => expect(tabOf("roles", ["about", "events"])).toBe("about"));
  it("falls back to About with no tab", () => expect(tabOf(null, ["about"])).toBe("about"));
});

describe("actionError", () => {
  it("a 403 says the permission is gone", () => expect(actionError(Object.assign(new Error("Forbidden"), { status: 403 }))).toBe("You no longer have permission for this."));
  it("other errors keep their text", () => expect(actionError(Object.assign(new Error("Role not found"), { status: 404 }))).toBe("Role not found"));
  it("unknown values get a plain message", () => expect(actionError("x")).toBe("Something went wrong. Please try again."));
});

const ORG = {
  name: "Chess Club",
  description: "We play chess.",
  applicationsOpenAt: "2026-12-01T00:00:00.000Z",
  applicationsCloseAt: null,
  membershipFeeCents: 25000,
  membershipExpiresAt: "2027-03-31T15:59:00.000Z",
};

describe("settingsForm", () => {
  it("shows pesos and Philippine times", () =>
    expect(settingsForm(ORG)).toEqual({
      name: "Chess Club",
      description: "We play chess.",
      opensAt: "2026-12-01T08:00",
      closesAt: "",
      fee: "250.00",
      feeEndsAt: "2027-03-31T23:59",
    }));
  it("a free org has an empty fee", () => expect(settingsForm({ ...ORG, membershipFeeCents: null }).fee).toBe(""));
});

describe("settingsChanges", () => {
  const form = settingsForm(ORG);
  it("nothing changed", () => expect(settingsChanges(ORG, form)).toEqual({ ok: false, error: "Nothing has changed." }));
  it("sends only the changed description", () => expect(settingsChanges(ORG, { ...form, description: "New." })).toEqual({ ok: true, body: { description: "New." } }));
  it("a cleared date is sent as null", () => expect(settingsChanges(ORG, { ...form, opensAt: "" })).toEqual({ ok: true, body: { applicationsOpenAt: null } }));
  it("a new date is sent in UTC", () =>
    expect(settingsChanges(ORG, { ...form, closesAt: "2027-01-15T17:00" })).toEqual({ ok: true, body: { applicationsCloseAt: "2027-01-15T09:00:00.000Z" } }));
  it("an emptied fee means free", () => expect(settingsChanges(ORG, { ...form, fee: "" })).toEqual({ ok: true, body: { membershipFeeCents: 0 } }));
  it("the same fee typed differently is no change", () => expect(settingsChanges(ORG, { ...form, fee: "250" })).toEqual({ ok: false, error: "Nothing has changed." }));
  it("a bad fee is refused", () => expect(settingsChanges(ORG, { ...form, fee: "abc" }).ok).toBe(false));
  it("a half-typed date is refused", () => expect(settingsChanges(ORG, { ...form, closesAt: "2027-01-15" })).toEqual({ ok: false, error: "Enter a complete date and time." }));
  it("the name is trimmed", () => expect(settingsChanges(ORG, { ...form, name: "  Chess Society " })).toEqual({ ok: true, body: { name: "Chess Society" } }));
});

describe("roleFormError", () => {
  it("accepts a title and a permission", () => expect(roleFormError("Treasurer", ["members.review"])).toBeNull());
  it("refuses a short or long title", () => {
    expect(roleFormError(" T ", ["members.review"])).toBe("The title must be 2 to 40 characters.");
    expect(roleFormError("x".repeat(41), ["members.review"])).toBe("The title must be 2 to 40 characters.");
  });
  it("refuses no permissions", () => expect(roleFormError("Treasurer", [])).toBe("Choose at least one permission."));
});

describe("canRemoveMember (Step 12c, the same rule as the API)", () => {
  const reviewer = { canReview: true, isDirector: false };
  const director = { canReview: true, isDirector: true };
  const plain = { canReview: false, isDirector: false };
  it("a reviewer removes a plain approved member; a viewer without members.review never sees the button", () => {
    expect(canRemoveMember({ status: "approved", roleId: null }, reviewer)).toBe(true);
    expect(canRemoveMember({ status: "approved", roleId: null }, plain)).toBe(false);
  });
  it("a member who holds a custom role: the Director only", () => {
    expect(canRemoveMember({ status: "approved", roleId: "r1" }, reviewer)).toBe(false);
    expect(canRemoveMember({ status: "approved", roleId: "r1" }, director)).toBe(true);
  });
  it("never the Director, never a member who is not approved", () => {
    expect(canRemoveMember({ status: "approved", roleId: "director" }, director)).toBe(false);
    for (const status of ["pending", "rejected", "removed"] as const) expect(canRemoveMember({ status, roleId: null }, director), status).toBe(false);
  });
});

describe("confirm texts", () => {
  it("removing says what happens: access goes, a fee paid in the last 28 days is refunded (12e), tickets stay, may apply again", () => {
    expect(removeConfirm("Ana Reyes")).toEqual({
      title: "Remove Ana Reyes?",
      body: "Ana Reyes loses member access at once. If they paid the membership fee in the last 28 days, it is refunded to them in full; tickets they already have stay. They can apply again.",
      confirmLabel: "Remove Ana Reyes",
      danger: true,
    });
  });
  it("declining names the person on the button and says they may apply again", () => {
    const t = declineConfirm("Ella");
    expect(t.confirmLabel).toBe("Decline Ella");
    expect(t.body).toContain("apply again");
    expect(t.danger).toBe(true);
  });
  it("deleting a role says a held role cannot be deleted (the API refuses)", () => {
    const t = deleteRoleConfirm("Treasurer");
    expect(t.title).toBe("Delete the role Treasurer?");
    expect(t.body).toContain("no member holds it");
  });
});

import { describe, expect, it } from "vitest";
import type { Membership } from "../src/api/types";
import { applyState, membershipFor, windowText } from "../src/lib/orgs";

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

describe("membershipFor", () => {
  const m = (orgId: string): Membership => ({ orgId, orgName: "X", status: "approved", appliedAt: NOW, decidedAt: null, roleId: null, roleTitle: null, isDirector: false, permissions: [] });
  it("finds the membership of an org, or undefined", () => {
    expect(membershipFor([m("a"), m("b")], "b")?.orgId).toBe("b");
    expect(membershipFor([m("a")], "z")).toBeUndefined();
  });
});

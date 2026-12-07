import { describe, expect, it } from "vitest";
import { isPermission, PERMISSION_INFO, PERMISSIONS, resolvePermissions } from "../../../src/lib/orgs/permissions";

describe("permissions", () => {
  it("events.recall is a permission of its own, separate from events.manage", () => {
    expect(PERMISSIONS).toContain("events.recall");
    expect(PERMISSIONS).toContain("events.manage");
    expect(isPermission("events.recall")).toBe(true);
    expect(PERMISSIONS).toHaveLength(7);
    expect(isPermission("logs.view")).toBe(true); // 12b: reading the activity log
  });
  it("every permission has a label and a description for the role page", () => {
    for (const p of PERMISSIONS) {
      expect(PERMISSION_INFO[p].label.length, p).toBeGreaterThan(0);
      expect(PERMISSION_INFO[p].description.length, p).toBeGreaterThan(0);
    }
  });
  it("the Director holds events.recall; a role holds it only when it lists it", () => {
    expect(resolvePermissions("director", undefined)).toContain("events.recall");
    expect(resolvePermissions("r1", ["events.manage"])).not.toContain("events.recall");
    expect(resolvePermissions("r1", ["events.recall"])).toEqual(["events.recall"]);
  });
});
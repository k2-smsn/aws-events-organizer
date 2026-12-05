import { beforeEach, describe, expect, it, vi } from "vitest";
import { PERMISSIONS } from "../src/lib/permissions";

// A fake table: "PK|SK" -> item. The mocked ddb.send below reads from it instead of calling AWS.
const table = vi.hoisted(() => ({}) as Record<string, Record<string, unknown>>);

vi.mock("../src/lib/db", () => ({
  TABLE: "test-table",
  ddb: {
    send: vi.fn(async (cmd: { input: { Key: { PK: string; SK: string } } }) => ({
      Item: table[`${cmd.input.Key.PK}|${cmd.input.Key.SK}`],
    })),
  },
}));

import { ddb } from "../src/lib/db";
import { getOrgAccess, requireOrgAccess } from "../src/lib/org-access";

const put = (pk: string, sk: string, item: Record<string, unknown>) => {
  table[`${pk}|${sk}`] = item;
};

beforeEach(() => {
  for (const key of Object.keys(table)) delete table[key];
  vi.mocked(ddb.send).mockClear();
});

describe("getOrgAccess / requireOrgAccess", () => {
  it("non-member: no access", async () => {
    expect(await getOrgAccess("o1", "u1")).toBeNull();
    vi.mocked(ddb.send).mockClear(); // count only the reads made by requireOrgAccess below
    const r = await requireOrgAccess("o1", "u1", "dashboard.view");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.response.statusCode).toBe(403);
    expect(ddb.send).toHaveBeenCalledTimes(1);
  });

  it("pending member: no access even if a roleId is present", async () => {
    put("ORG#o1", "MEMBER#u1", { status: "pending", roleId: "director" });
    const r = await requireOrgAccess("o1", "u1", "dashboard.view");
    expect(r.ok).toBe(false);
    expect(ddb.send).toHaveBeenCalledTimes(1);
  });

  it("approved member without a role: no permissions, one read", async () => {
    put("ORG#o1", "MEMBER#u1", { status: "approved" });
    const r = await requireOrgAccess("o1", "u1", "members.review");
    expect(r.ok).toBe(false);
    expect(ddb.send).toHaveBeenCalledTimes(1);
  });

  it("the name on the membership comes with the access (the actor of the activity log), for every kind of member", async () => {
    put("ORG#o1", "MEMBER#d", { status: "approved", roleId: "director", name: "Dana" });
    put("ORG#o1", "MEMBER#p", { status: "approved", name: "Paolo" });
    put("ORG#o1", "MEMBER#r", { status: "approved", roleId: "r1", name: "Rina" });
    put("ORG#o1", "ROLE#r1", { permissions: ["logs.view"] });
    put("ORG#o1", "MEMBER#n", { status: "approved" });
    expect((await getOrgAccess("o1", "d"))?.name).toBe("Dana");
    expect((await getOrgAccess("o1", "p"))?.name).toBe("Paolo");
    expect(await getOrgAccess("o1", "r")).toMatchObject({ name: "Rina", permissions: ["logs.view"] });
    expect(await getOrgAccess("o1", "n")).not.toHaveProperty("name");
  });

  it("director: every permission and director-only actions, one read, no role item", async () => {
    put("ORG#o1", "MEMBER#u1", { status: "approved", roleId: "director" });
    for (const p of PERMISSIONS) {
      expect((await requireOrgAccess("o1", "u1", p)).ok).toBe(true);
    }
    expect((await requireOrgAccess("o1", "u1", "director")).ok).toBe(true);
    // one check per permission plus the director-only check, each exactly one read
    expect(ddb.send).toHaveBeenCalledTimes(PERMISSIONS.length + 1);
  });

  it("custom role: only its permissions, never director-only, two reads", async () => {
    put("ORG#o1", "MEMBER#u1", { status: "approved", roleId: "r1" });
    put("ORG#o1", "ROLE#r1", { title: "Reviewer", permissions: ["members.review"] });

    expect((await requireOrgAccess("o1", "u1", "members.review")).ok).toBe(true);
    expect(ddb.send).toHaveBeenCalledTimes(2);

    expect((await requireOrgAccess("o1", "u1", "dashboard.view")).ok).toBe(false);
    expect((await requireOrgAccess("o1", "u1", "director")).ok).toBe(false);
  });

  it("list of permissions: passes if the caller holds at least one of them", async () => {
    put("ORG#o1", "MEMBER#u1", { status: "approved", roleId: "r1" });
    put("ORG#o1", "ROLE#r1", { title: "Reviewer", permissions: ["members.review"] });
    put("ORG#o1", "MEMBER#u2", { status: "approved", roleId: "director" });

    expect((await requireOrgAccess("o1", "u1", ["dashboard.view", "members.review"])).ok).toBe(true);
    expect((await requireOrgAccess("o1", "u1", ["dashboard.view", "events.manage"])).ok).toBe(false);
    expect((await requireOrgAccess("o1", "u2", ["dashboard.view"])).ok).toBe(true);
  });

  it("role item deleted: grants nothing and does not crash", async () => {
    put("ORG#o1", "MEMBER#u1", { status: "approved", roleId: "gone" });
    const r = await requireOrgAccess("o1", "u1", "members.review");
    expect(r.ok).toBe(false);
  });

  it("unknown permission strings stored on a role are ignored", async () => {
    put("ORG#o1", "MEMBER#u1", { status: "approved", roleId: "r1" });
    put("ORG#o1", "ROLE#r1", { title: "Odd", permissions: ["dashboard.view", "delete.everything"] });
    const access = await getOrgAccess("o1", "u1");
    expect(access?.permissions).toEqual(["dashboard.view"]);
  });

  it("a director of one org has no access in another org", async () => {
    put("ORG#o1", "MEMBER#u1", { status: "approved", roleId: "director" });
    expect((await requireOrgAccess("o2", "u1", "dashboard.view")).ok).toBe(false);
  });
});
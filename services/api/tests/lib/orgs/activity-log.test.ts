import { describe, expect, it } from "vitest";
import {
  allFieldChanges,
  fieldChanges,
  LOG_ACTIONS,
  logItem,
  logSubject,
  logText,
  logValue,
  MAX_LOG_TEXT,
  namedFields,
  newLogId,
  orgActor,
  orgLogsQuery,
  toLogRow,
} from "../../../src/lib/orgs/activity-log";

const NOW = "2030-01-01T02:00:00.000Z";
const putOf = (item: ReturnType<typeof logItem>) => item.Put!;

describe("logValue", () => {
  it("keeps numbers, booleans and short text; undefined and null become null", () => {
    expect(logValue(25000)).toBe(25000);
    expect(logValue(false)).toBe(false);
    expect(logValue("Chess Club")).toBe("Chess Club");
    expect(logValue(undefined)).toBeNull();
    expect(logValue(null)).toBeNull();
  });
  it("lists become 'a, b', objects JSON, and long text is cut to the limit", () => {
    expect(logValue(["members.review", "logs.view"])).toBe("members.review, logs.view");
    expect(logValue({ type: "none" })).toBe('{"type":"none"}');
    const cut = logValue("x".repeat(500)) as string;
    expect(cut).toHaveLength(MAX_LOG_TEXT);
    expect(cut.endsWith("...")).toBe(true);
  });
});

describe("fieldChanges and allFieldChanges", () => {
  it("lists only the sent fields that changed, before and after", () => {
    const before = { name: "Chess Club", membershipFeeCents: 20000, description: "Old" };
    expect(fieldChanges(before, { name: "Chess Club", membershipFeeCents: 25000 })).toEqual([{ field: "membershipFeeCents", from: 20000, to: 25000 }]);
  });
  it("a field set for the first time comes from null; a cleared one goes to null", () => {
    expect(fieldChanges({}, { membershipExpiresAt: "2030-06-01" })).toEqual([{ field: "membershipExpiresAt", from: null, to: "2030-06-01" }]);
    expect(fieldChanges({ applicationsOpenAt: "x" }, { applicationsOpenAt: null })).toEqual([{ field: "applicationsOpenAt", from: "x", to: null }]);
  });
  it("lists compare as text, so the same permissions in a new array are no change", () => {
    expect(fieldChanges({ permissions: ["a", "b"] }, { permissions: ["a", "b"] })).toEqual([]);
  });
  it("allFieldChanges also reports a field that the replacement dropped", () => {
    const before = { name: "General", memberPriceCents: 10000, nonMemberPriceCents: 15000, capacity: 100 };
    const after = { name: "General", nonMemberPriceCents: 15000, capacity: 50 };
    expect(allFieldChanges(before, after)).toEqual([
      { field: "memberPriceCents", from: 10000, to: null },
      { field: "capacity", from: 100, to: 50 },
    ]);
  });
  it("namedFields flattens tiers to '<name>.<field>', leaving out the id and the name", () => {
    expect(namedFields([{ tierId: "t1", name: "General", nonMemberPriceCents: 15000 } as { name: string }])).toEqual({ "General.nonMemberPriceCents": 15000 });
  });
});

describe("the entry item", () => {
  it("an id starts with the time, so text order is time order", () => {
    const id = newLogId(NOW);
    expect(id).toMatch(/^2030-01-01T02:00:00\.000Z-[0-9a-f]{8}$/);
    expect(newLogId(NOW)).not.toBe(id);
  });
  it("is a Put into the org's OWN log partition that never overwrites an entry", () => {
    const put = putOf(logItem({ orgId: "o1", action: "member.approved", actor: { id: "ben", name: "Ben Cruz" }, now: NOW, target: { userId: "ana", name: "Ana Reyes" } }));
    expect(put.Item).toMatchObject({
      PK: "ORGLOG#o1",
      orgId: "o1",
      action: "member.approved",
      actorId: "ben",
      actorName: "Ben Cruz",
      userId: "ana",
      targetName: "Ana Reyes",
      subject: "MEMBER#ana",
      createdAt: NOW,
    });
    expect(put.Item!.SK).toBe(put.Item!.id);
    expect(put.ConditionExpression).toBe("attribute_not_exists(#pk)");
    expect(put.ExpressionAttributeNames).toEqual({ "#pk": "PK" });
  });
  it("has no status, no TTL and no index keys (it must not reach the stream filters or expire)", () => {
    const item = putOf(logItem({ orgId: "o1", action: "org.updated", actor: { id: "ben" }, now: NOW })).Item!;
    for (const key of ["status", "ttl", "GSI1PK", "GSI2PK", "GSI3PK"]) expect(item, key).not.toHaveProperty(key);
  });
  it("leaves out what is missing (never undefined) and an empty change list", () => {
    const item = putOf(logItem({ orgId: "o1", action: "org.updated", actor: { id: "ben" }, now: NOW, changes: [] })).Item!;
    expect(Object.values(item)).not.toContain(undefined);
    expect(item).not.toHaveProperty("actorName");
    expect(item).not.toHaveProperty("changes");
    expect(item).not.toHaveProperty("targetName");
    expect(item.subject).toBe("ORG");
  });
  it("the subject is the member, else the event (a tier belongs to its event), else the role, else the org", () => {
    expect(logSubject({ userId: "u", eventId: "e" })).toBe("MEMBER#u");
    expect(logSubject({ eventId: "e", tierId: "t" })).toBe("EVENT#e");
    expect(logSubject({ roleId: "r" })).toBe("ROLE#r");
    expect(logSubject({ name: "Chess Club" })).toBe("ORG");
    expect(logSubject(undefined)).toBe("ORG");
  });
  it("orgActor takes the name from the access check when there is one", () => {
    expect(orgActor("ben", { name: "Ben Cruz" })).toEqual({ id: "ben", name: "Ben Cruz" });
    expect(orgActor("ben", {})).toEqual({ id: "ben" });
  });
});

describe("reading", () => {
  it("the query reads one org's log partition, newest first, consistently", () => {
    const q = orgLogsQuery({ orgId: "o1", limit: 20, startKey: { PK: "ORGLOG#o1", SK: "x" } });
    expect(q).toMatchObject({ KeyConditionExpression: "#pk = :pk", ExpressionAttributeValues: { ":pk": "ORGLOG#o1" }, ScanIndexForward: false, ConsistentRead: true, Limit: 20 });
    expect(q.ExclusiveStartKey).toEqual({ PK: "ORGLOG#o1", SK: "x" });
    expect(orgLogsQuery({ orgId: "o1", limit: 5 })).not.toHaveProperty("ExclusiveStartKey");
  });
  it("every action has a sentence", () => {
    for (const action of LOG_ACTIONS) {
      const text = logText({ action, actorName: "Ben", targetName: "Ana" });
      expect(text, action).toMatch(/^Ben .+\.$/);
      expect(text, action).not.toContain("undefined");
    }
  });
  it("sentences name who did it and to what; missing names still read well", () => {
    expect(logText({ action: "member.approved", actorName: "Ben Cruz", targetName: "Ana Reyes" })).toBe("Ben Cruz approved Ana Reyes's application.");
    expect(logText({ action: "event.recalled", targetName: "Gala" })).toBe("Someone recalled the event Gala.");
    expect(logText({ action: "member.removed", actorName: "Ben Cruz", targetName: "Ana Reyes" })).toBe("Ben Cruz removed Ana Reyes from the org.");
    expect(logText({ action: "role.deleted", actorName: "Ben" })).toBe("Ben deleted the role (unnamed).");
    expect(logText({ action: "something.new", actorName: "Ben" })).toBe("Ben did something.new.");
  });
  it("a row shows money as PHP 150.00 and keeps ids, changes and details", () => {
    const row = toLogRow({
      id: "i1",
      createdAt: NOW,
      action: "org.updated",
      actorId: "ben",
      actorName: "Ben Cruz",
      subject: "ORG",
      changes: [{ field: "membershipFeeCents", from: 15000, to: 25000 }, { field: "name", from: "A", to: "B" }],
      details: { paymentId: "p1", amountCents: 25000 },
    });
    expect(row).toEqual({
      id: "i1",
      at: NOW,
      action: "org.updated",
      text: "Ben Cruz changed the org settings.",
      actorId: "ben",
      actorName: "Ben Cruz",
      refs: {},
      changes: [
        { field: "membershipFeeCents", from: "PHP 150.00", to: "PHP 250.00" },
        { field: "name", from: "A", to: "B" },
      ],
      details: { paymentId: "p1", amountCents: "PHP 250.00" },
    });
  });
  it("a row lists the refs that exist, and empty changes and details when there are none", () => {
    const row = toLogRow({ id: "i", createdAt: NOW, action: "tier.deleted", actorId: "ben", eventId: "e1", tierId: "t1" });
    expect(row.refs).toEqual({ eventId: "e1", tierId: "t1" });
    expect(row.actorName).toBeNull();
    expect(row.changes).toEqual([]);
    expect(row.details).toEqual({});
  });
});

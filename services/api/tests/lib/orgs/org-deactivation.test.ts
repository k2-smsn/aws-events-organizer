import { describe, expect, it } from "vitest";
import { deactivateUpdate, orgNotInactiveCheck, reactivateUpdate, upcomingOrgEventsQuery } from "../../../src/lib/orgs/org-deactivation";

const NOW = "2030-03-01T00:00:00.000Z";

describe("deactivateUpdate", () => {
  it("makes an ACTIVE org inactive with when, who and why, and takes it off the TERMENDS index", () => {
    const u = deactivateUpdate({ orgId: "o1", by: "admin1", reason: "The org has closed.", now: NOW });
    expect(u.Key).toEqual({ PK: "ORG#o1", SK: "META" });
    expect(u.UpdateExpression).toBe("SET #status = :inactive, #at = :now, #by = :by, #reason = :reason, #updatedAt = :now REMOVE #g3pk, #g3sk");
    expect(u.ConditionExpression).toBe("#status = :active");
    expect(u.ExpressionAttributeNames).toMatchObject({ "#at": "deactivatedAt", "#by": "deactivatedBy", "#reason": "deactivateReason", "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" });
    expect(u.ExpressionAttributeValues).toEqual({ ":inactive": "inactive", ":active": "active", ":now": NOW, ":by": "admin1", ":reason": "The org has closed." });
  });
});

describe("reactivateUpdate", () => {
  it("an org with a term end date goes back on the TERMENDS index; the deactivation fields go", () => {
    const u = reactivateUpdate({ orgId: "o1", termEndsAt: "2030-05-31T15:59:00.000Z", now: NOW });
    expect(u.UpdateExpression).toBe("SET #status = :active, #updatedAt = :now, #g3pk = :g3pk, #g3sk = :g3sk REMOVE #at, #by, #reason");
    expect(u.ConditionExpression).toBe("#status = :inactive");
    expect(u.ExpressionAttributeValues).toMatchObject({ ":g3pk": "TERMENDS", ":g3sk": "2030-05-31T15:59:00.000Z" });
  });

  it("an org without an end date gets no index keys (and no unused names or values)", () => {
    const u = reactivateUpdate({ orgId: "o1", termEndsAt: undefined, now: NOW });
    expect(u.UpdateExpression).toBe("SET #status = :active, #updatedAt = :now REMOVE #at, #by, #reason");
    expect(u.ExpressionAttributeNames).not.toHaveProperty("#g3pk");
    expect(u.ExpressionAttributeValues).toEqual({ ":active": "active", ":inactive": "inactive", ":now": NOW });
  });
});

describe("orgNotInactiveCheck", () => {
  it("holds while the org META is not inactive", () => {
    expect(orgNotInactiveCheck("o1").ConditionCheck).toMatchObject({
      Key: { PK: "ORG#o1", SK: "META" },
      ConditionExpression: "#status <> :inactive",
      ExpressionAttributeValues: { ":inactive": "inactive" },
    });
  });
});

describe("upcomingOrgEventsQuery", () => {
  it("the org's events starting after now on GSI1, every status, ids only, paged", () => {
    const q = upcomingOrgEventsQuery({ orgId: "o1", now: NOW });
    expect(q).toMatchObject({
      IndexName: "GSI1",
      KeyConditionExpression: "#pk = :pk AND #sk BETWEEN :from AND :to",
      ExpressionAttributeValues: { ":pk": "ORG#o1", ":from": `EVENT#${NOW}`, ":to": "EVENT#9999" },
      ProjectionExpression: "eventId",
    });
    expect(q).not.toHaveProperty("ExclusiveStartKey");
    expect(upcomingOrgEventsQuery({ orgId: "o1", now: NOW, startKey: { PK: "x" } }).ExclusiveStartKey).toEqual({ PK: "x" });
  });
});

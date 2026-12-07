import { describe, expect, it } from "vitest";
import { endedMembersQuery, endedTermsQuery, EXPIRY_ITEM, expiryNoteItems, termDoneUpdate } from "../../../src/lib/membership/membership-expiry-items";

const NOW = "2030-06-01T01:00:00.000Z";

describe("endedTermsQuery", () => {
  const q = endedTermsQuery(NOW);

  it("reads the TERMENDS partition of GSI3 up to now (a term ending exactly now has ended)", () => {
    expect(q.IndexName).toBe("GSI3");
    expect(q.KeyConditionExpression).toBe("#g3pk = :terms AND #g3sk <= :now");
    expect(q.ExpressionAttributeNames).toEqual({ "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" });
    expect(q.ExpressionAttributeValues).toEqual({ ":terms": "TERMENDS", ":now": NOW });
  });
  it("continues from a key", () => {
    expect(q).not.toHaveProperty("ExclusiveStartKey");
    const key = { PK: "ORG#o1", SK: "META", GSI3PK: "TERMENDS", GSI3SK: NOW };
    expect(endedTermsQuery(NOW, key).ExclusiveStartKey).toEqual(key);
  });
});

describe("endedMembersQuery", () => {
  const q = endedMembersQuery({ orgId: "o1", termId: "t2", paidOnly: true, limit: 100 });

  it("reads the org's members from its own partition, consistently", () => {
    expect(q).not.toHaveProperty("IndexName");
    expect(q.KeyConditionExpression).toBe("#pk = :pk AND begins_with(#sk, :prefix)");
    expect(q.ExpressionAttributeValues).toEqual({ ":pk": "ORG#o1", ":prefix": "MEMBER#", ":approved": "approved", ":termId": "t2" });
    expect(q.ConsistentRead).toBe(true);
    expect(q.Limit).toBe(100);
  });
  it("a term with a fee: approved members who joined AND paid for THIS term and were not told yet", () => {
    expect(q.FilterExpression).toBe("#status = :approved AND #joined = :termId AND #paidTerm = :termId AND (attribute_not_exists(#noted) OR #noted <> :termId)");
    expect(q.ExpressionAttributeNames).toEqual({ "#pk": "PK", "#sk": "SK", "#status": "status", "#joined": "joinedTermId", "#noted": "expiryNotedTermId", "#paidTerm": "paidTermId" });
  });
  it("a free term: approved members who joined it (payment plays no part), not told yet", () => {
    const free = endedMembersQuery({ orgId: "o1", termId: "t2", paidOnly: false, limit: 100 });
    expect(free.FilterExpression).toBe("#status = :approved AND #joined = :termId AND (attribute_not_exists(#noted) OR #noted <> :termId)");
    expect(free.ExpressionAttributeNames).toEqual({ "#pk": "PK", "#sk": "SK", "#status": "status", "#joined": "joinedTermId", "#noted": "expiryNotedTermId" });
  });
  it("continues from a key", () => {
    const key = { PK: "ORG#o1", SK: "MEMBER#u1" };
    expect(endedMembersQuery({ orgId: "o1", termId: "t2", paidOnly: true, limit: 5, startKey: key }).ExclusiveStartKey).toEqual(key);
  });
});

describe("expiryNoteItems", () => {
  const items = expiryNoteItems({ orgId: "o1", userId: "u1", termId: "t2", paidOnly: true, orgName: "Chess Club", now: NOW });

  it("keeps the three items in the order EXPIRY_ITEM names", () => {
    expect(items).toHaveLength(3);
    expect(items[EXPIRY_ITEM.member]!.Update!.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(items[EXPIRY_ITEM.org]!.ConditionCheck!.Key).toEqual({ PK: "ORG#o1", SK: "META" });
    expect(items[EXPIRY_ITEM.note]!.Put).toBeDefined();
  });
  it("member (fee term): marked as told for this term, only if they still joined and paid it, are approved and were not told yet", () => {
    const m = items[EXPIRY_ITEM.member]!.Update!;
    expect(m.UpdateExpression).toBe("SET #noted = :termId");
    expect(m.ConditionExpression).toBe("#status = :approved AND #joined = :termId AND #paidTerm = :termId AND (attribute_not_exists(#noted) OR #noted <> :termId)");
    expect(m.ExpressionAttributeValues).toEqual({ ":termId": "t2", ":approved": "approved" });
  });
  it("member (free term): no payment condition", () => {
    const m = expiryNoteItems({ orgId: "o1", userId: "u1", termId: "t2", paidOnly: false, now: NOW })[EXPIRY_ITEM.member]!.Update!;
    expect(m.ConditionExpression).toBe("#status = :approved AND #joined = :termId AND (attribute_not_exists(#noted) OR #noted <> :termId)");
    expect(m.ExpressionAttributeNames).not.toHaveProperty("#paidTerm");
  });
  it("org: still this term, and it has ended (a date moved later in the meantime refuses the note)", () => {
    const c = items[EXPIRY_ITEM.org]!.ConditionCheck!;
    expect(c.ConditionExpression).toBe("#term = :termId AND #ends <= :now");
    expect(c.ExpressionAttributeNames).toEqual({ "#term": "termId", "#ends": "membershipExpiresAt" });
    expect(c.ExpressionAttributeValues).toEqual({ ":termId": "t2", ":now": NOW });
  });
  it("note: \"membership ended\" in the member's own partition, pointing at the org", () => {
    const item = items[EXPIRY_ITEM.note]!.Put!.Item!;
    expect(item).toMatchObject({ PK: "USER#u1", kind: "membership_ended", title: "Membership ended", orgId: "o1", createdAt: NOW });
    expect(item.body).toContain("Chess Club");
    expect(item).not.toHaveProperty("eventId");
  });
  it("without the org name the note still reads well", () => {
    const item = expiryNoteItems({ orgId: "o1", userId: "u1", termId: "t2", paidOnly: false, now: NOW })[EXPIRY_ITEM.note]!.Put!.Item!;
    expect(item.body).toContain("Your membership in the org has ended.");
  });
});

describe("termDoneUpdate", () => {
  it("takes the org off the index, only while it still runs this ended term", () => {
    const u = termDoneUpdate({ orgId: "o1", termId: "t2", now: NOW });
    expect(u.Key).toEqual({ PK: "ORG#o1", SK: "META" });
    expect(u.UpdateExpression).toBe("REMOVE #g3pk, #g3sk");
    expect(u.ConditionExpression).toBe("#term = :termId AND #ends <= :now");
    expect(u.ExpressionAttributeNames).toEqual({ "#term": "termId", "#ends": "membershipExpiresAt", "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" });
  });
});

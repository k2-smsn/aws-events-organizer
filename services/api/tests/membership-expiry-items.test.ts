import { describe, expect, it } from "vitest";
import { endedTermsQuery, EXPIRY_ITEM, expiryNoteItems } from "../src/lib/membership-expiry-items";

const NOW = "2030-06-01T01:00:00.000Z";
const END = "2030-06-01T00:00:00.000Z";

describe("endedTermsQuery", () => {
  const q = endedTermsQuery(NOW, 100);

  it("reads the MEMBERTERMS partition of GSI3 up to now (a term ending exactly now has ended)", () => {
    expect(q.IndexName).toBe("GSI3");
    expect(q.KeyConditionExpression).toBe("#g3pk = :terms AND #g3sk <= :now");
    expect(q.ExpressionAttributeNames).toEqual({ "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" });
    expect(q.ExpressionAttributeValues).toEqual({ ":terms": "MEMBERTERMS", ":now": NOW });
    expect(q.Limit).toBe(100);
    expect(q).not.toHaveProperty("FilterExpression");
  });
  it("continues from a key", () => {
    expect(q).not.toHaveProperty("ExclusiveStartKey");
    const key = { PK: "ORG#o1", SK: "MEMBER#u1", GSI3PK: "MEMBERTERMS", GSI3SK: END };
    expect(endedTermsQuery(NOW, 5, key).ExclusiveStartKey).toEqual(key);
  });
});

describe("expiryNoteItems", () => {
  const items = expiryNoteItems({ orgId: "o1", userId: "u1", termEndsAt: END, orgName: "Chess Club", now: NOW });

  it("keeps the two items in the order EXPIRY_ITEM names", () => {
    expect(items).toHaveLength(2);
    expect(items[EXPIRY_ITEM.member]!.Update!.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(items[EXPIRY_ITEM.note]!.Put).toBeDefined();
  });
  it("member: leaves the index only while it still lists THIS term, and remembers when it was noted", () => {
    const m = items[EXPIRY_ITEM.member]!.Update!;
    expect(m.UpdateExpression).toBe("SET #notedAt = :now REMOVE #g3pk, #g3sk");
    expect(m.ConditionExpression).toBe("#g3pk = :terms AND #g3sk = :termEndsAt");
    expect(m.ExpressionAttributeNames).toEqual({ "#notedAt": "expiryNotedAt", "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" });
    expect(m.ExpressionAttributeValues).toEqual({ ":now": NOW, ":terms": "MEMBERTERMS", ":termEndsAt": END });
  });
  it("note: \"membership expired\" in the member's own partition, pointing at the org", () => {
    const item = items[EXPIRY_ITEM.note]!.Put!.Item!;
    expect(item).toMatchObject({ PK: "USER#u1", kind: "membership_expired", title: "Membership expired", orgId: "o1", createdAt: NOW });
    expect(item.body).toContain("Chess Club");
    expect(item).not.toHaveProperty("eventId");
  });
  it("without the org name the note still reads well", () => {
    const item = expiryNoteItems({ orgId: "o1", userId: "u1", termEndsAt: END, now: NOW })[EXPIRY_ITEM.note]!.Put!.Item!;
    expect(item.body).toContain("Your membership in the org has expired.");
  });
});

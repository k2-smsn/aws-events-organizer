import { describe, expect, it } from "vitest";
import { ATTENDANCE_PAGE_SIZE, holdersQuery, tierCounts, tiersQuery, toHolders, UNKNOWN_NAME } from "../../../src/lib/events/attendance";

// Step 15: the attendance dashboard's reads and the shape of its answer.
describe("attendance queries", () => {
  it("tiers: the event's TIER# items, consistent", () => {
    expect(tiersQuery("e1")).toMatchObject({
      KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :tier)",
      ExpressionAttributeValues: { ":pk": "EVENT#e1", ":tier": "TIER#" },
      ConsistentRead: true,
    });
  });

  it("holders: by default confirmed and refund_pending tickets only (never held), 100 read per page", () => {
    const q = holdersQuery({ eventId: "e1", all: false });
    expect(q).toMatchObject({ ExpressionAttributeValues: { ":pk": "EVENT#e1", ":ticket": "TICKET#", ":s0": "confirmed", ":s1": "refund_pending" }, ConsistentRead: true, Limit: ATTENDANCE_PAGE_SIZE });
    expect(q.FilterExpression).toBe("#status IN (:s0, :s1)");
    expect(q.ExclusiveStartKey).toBeUndefined();
    expect(ATTENDANCE_PAGE_SIZE).toBe(100);
  });

  it("holders with all: also cancelled and refunded, still never held; a cursor continues", () => {
    const q = holdersQuery({ eventId: "e1", all: true, startKey: { PK: "EVENT#e1", SK: "TICKET#u1" } });
    expect(q.FilterExpression).toBe("#status IN (:s0, :s1, :s2, :s3)");
    expect(Object.values(q.ExpressionAttributeValues!)).not.toContain("held");
    expect(Object.values(q.ExpressionAttributeValues!)).toEqual(expect.arrayContaining(["cancelled", "refunded"]));
    expect(q.ExclusiveStartKey).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
  });
});

describe("tierCounts", () => {
  it("Open Lab: 30 tickets, 12 sold, 2 on hold, 9 checked in; tiers by name and summed", () => {
    const result = tierCounts([
      { tierId: "t2", name: "VIP", capacity: 10, taken: 4, sold: 4, checkedIn: 1 },
      { tierId: "t1", name: "General", capacity: 30, taken: 14, sold: 12, checkedIn: 9 },
    ]);
    expect(result.tiers).toEqual([
      { tierId: "t1", name: "General", capacity: 30, sold: 12, held: 2, checkedIn: 9 },
      { tierId: "t2", name: "VIP", capacity: 10, sold: 4, held: 0, checkedIn: 1 },
    ]);
    expect(result.totals).toEqual({ capacity: 40, sold: 16, held: 2, checkedIn: 10 });
  });

  it("a tier made before check-in existed has no checkedIn counter: 0; counters never go below 0", () => {
    expect(tierCounts([{ tierId: "t1", name: "General", capacity: 5, taken: 1, sold: 2 }]).tiers[0]).toMatchObject({ held: 0, checkedIn: 0 });
  });

  it("no tiers: all zero", () => {
    expect(tierCounts([])).toEqual({ tiers: [], totals: { capacity: 0, sold: 0, held: 0, checkedIn: 0 } });
  });
});

describe("toHolders", () => {
  const tierNames = new Map([["t1", "General"]]);
  it("one row per ticket, names A to Z, no user ids; a missing name or tier is said plainly", () => {
    const rows = toHolders(
      [
        { userId: "dan", tierId: "t1", status: "confirmed", pricePaidCents: 0, checkedInAt: "2030-01-01T10:02:00.000Z" },
        { userId: "ana", tierId: "t1", status: "refund_pending", pricePaidCents: 15000 },
        { userId: "gone", tierId: "t9", status: "cancelled", pricePaidCents: 0, cancelledAt: "2030-01-01T09:00:00.000Z" },
      ],
      new Map([
        ["dan", "Dan Santos"],
        ["ana", "ana Reyes"],
      ]),
      tierNames
    );
    expect(rows).toEqual([
      { name: "ana Reyes", tierId: "t1", tierName: "General", status: "refund_pending", pricePaidCents: 15000, checkedInAt: null, cancelledAt: null },
      { name: "Dan Santos", tierId: "t1", tierName: "General", status: "confirmed", pricePaidCents: 0, checkedInAt: "2030-01-01T10:02:00.000Z", cancelledAt: null },
      { name: UNKNOWN_NAME, tierId: "t9", tierName: "Removed tier", status: "cancelled", pricePaidCents: 0, checkedInAt: null, cancelledAt: "2030-01-01T09:00:00.000Z" },
    ]);
    expect(JSON.stringify(rows)).not.toContain("userId");
  });
});

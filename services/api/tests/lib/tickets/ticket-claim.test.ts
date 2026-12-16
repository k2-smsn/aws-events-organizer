import { describe, expect, it } from "vitest";
import { claimItems } from "../../../src/lib/tickets/ticket-claim";
import { claimFailure, CLAIM_ITEM, parseClaimBody } from "../../../src/lib/tickets/ticket-rules";
import { ticketGsi1, ticketKey } from "../../../src/lib/core/keys";

describe("parseClaimBody", () => {
  it("accepts exactly { tierId }", () => {
    expect(parseClaimBody('{"tierId":"abc"}')).toEqual({ ok: true, tierId: "abc" });
  });
  it("rejects bad bodies with a clear message", () => {
    expect(parseClaimBody(undefined)).toEqual({ ok: false, error: "Body must be valid JSON" });
    expect(parseClaimBody("{bad")).toEqual({ ok: false, error: "Body must be valid JSON" });
    expect(parseClaimBody("[1]")).toEqual({ ok: false, error: "Body must be a JSON object" });
    expect(parseClaimBody("null")).toEqual({ ok: false, error: "Body must be a JSON object" });
    expect(parseClaimBody("{}")).toEqual({ ok: false, error: "tierId: is required" });
    expect(parseClaimBody('{"tierId":5}')).toEqual({ ok: false, error: "tierId: must be a non-empty string" });
    expect(parseClaimBody('{"tierId":"  "}')).toEqual({ ok: false, error: "tierId: must be a non-empty string" });
    expect(parseClaimBody('{"tierId":"a","price":0}')).toEqual({ ok: false, error: 'Unrecognized key: "price"' });
  });
});

describe("claimFailure", () => {
  const F = "ConditionalCheckFailed";
  it("maps the failed item to the reason", () => {
    expect(claimFailure([F, undefined, undefined])).toBe("tier");
    expect(claimFailure(["None", F, "None"])).toBe("ticket");
    expect(claimFailure(["None", "None", F])).toBe("event");
  });
  it("priority: event not on sale > already has a ticket > sold out", () => {
    expect(claimFailure([F, F, F])).toBe("event");
    expect(claimFailure([F, F, "None"])).toBe("ticket");
  });
  it("no false condition means another transaction was in the way: conflict (retry)", () => {
    expect(claimFailure(["TransactionConflict", "None", "None"])).toBe("conflict");
    expect(claimFailure([])).toBe("conflict");
  });
});

describe("claimItems", () => {
  const p = { eventId: "e1", orgId: "o1", userId: "u1", tierId: "t1", startsAt: "2030-06-01T08:00:00.000Z", endsAt: "2030-06-01T12:00:00.000Z", eventTitle: "Intramurals Night", pricePaidCents: 0, now: "2030-01-01T00:00:00.000Z" };
  const items = claimItems(p);

  it("has the four items in the order CLAIM_ITEM names", () => {
    expect(items).toHaveLength(4);
    expect(items[CLAIM_ITEM.tier].Update).toBeDefined();
    expect(items[CLAIM_ITEM.ticket].Put).toBeDefined();
    expect(items[CLAIM_ITEM.event].ConditionCheck).toBeDefined();
    expect(items[CLAIM_ITEM.note].Put).toBeDefined();
  });

  it("note: the student's own \"ticket confirmed\" note, written with the ticket", () => {
    const put = items[CLAIM_ITEM.note].Put!;
    expect(put.Item).toMatchObject({
      PK: "USER#u1",
      kind: "ticket_confirmed",
      title: "Ticket confirmed",
      body: "Your ticket for Intramurals Night is confirmed.",
      eventId: "e1",
      createdAt: p.now,
    });
    expect(put.Item!.SK).toMatch(/^NOTIF#2030-01-01T00:00:00\.000Z-[0-9a-f]{8}$/);
    expect(Object.values(put.Item!).includes(undefined)).toBe(false);
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK)");
  });

  it("tier: both counters +1, only while taken < capacity", () => {
    const u = items[CLAIM_ITEM.tier].Update!;
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(u.UpdateExpression).toBe("SET #taken = #taken + :one, #sold = #sold + :one");
    expect(u.ConditionExpression).toBe("#taken < #capacity");
    expect(u.ExpressionAttributeNames).toEqual({ "#taken": "taken", "#sold": "sold", "#capacity": "capacity" });
  });

  it("ticket: confirmed, keyed per student, GSI1 by event end, blocked unless none or cancelled/refunded", () => {
    const put = items[CLAIM_ITEM.ticket].Put!;
    expect(put.Item).toMatchObject({
      ...ticketKey("e1", "u1"),
      GSI1PK: "USER#u1",
      GSI1SK: "TICKET#2030-06-01T12:00:00.000Z",
      startsAt: p.startsAt,
      eventId: "e1", orgId: "o1", userId: "u1", tierId: "t1",
      status: "confirmed", pricePaidCents: 0, createdAt: p.now, confirmedAt: p.now,
    });
    expect(Object.values(put.Item!).includes(undefined)).toBe(false);
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK) OR #status IN (:cancelled, :refunded)");
  });

  it("event: still published and not started", () => {
    const c = items[CLAIM_ITEM.event].ConditionCheck!;
    expect(c.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(c.ConditionExpression).toBe("#status = :published AND #startsAt > :now");
    expect(c.ExpressionAttributeNames).toEqual({ "#status": "status", "#startsAt": "startsAt" });
    expect(c.ExpressionAttributeValues).toEqual({ ":published": "published", ":now": p.now });
  });

  it("ticket keys: one item per student per event, GSI1 USER#id / TICKET#endsAt", () => {
    expect(ticketKey("e1", "u1")).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(ticketGsi1("u1", "2030-06-01T08:00:00.000Z")).toEqual({ GSI1PK: "USER#u1", GSI1SK: "TICKET#2030-06-01T08:00:00.000Z" });
  });
});

describe("claimItems for a PAID ticket (hold)", () => {
  const p = {
    eventId: "e1", orgId: "o1", userId: "u1", tierId: "t1", startsAt: "2030-06-01T08:00:00.000Z", endsAt: "2030-06-01T12:00:00.000Z",
    eventTitle: "Intramurals Night", pricePaidCents: 10000, now: "2030-01-01T00:00:00.000Z",
    hold: { expiresAt: "2030-01-01T00:15:00.000Z", ttl: 1893457500, refundableUntil: "2030-05-29T08:00:00.000Z" },
  };
  const items = claimItems(p);

  it("keeps the same three items in the same order and writes no note yet (the payment confirms the ticket)", () => {
    expect(items).toHaveLength(3);
    expect(items[CLAIM_ITEM.tier].Update).toBeDefined();
    expect(items[CLAIM_ITEM.ticket].Put).toBeDefined();
    expect(items[CLAIM_ITEM.event].ConditionCheck).toBeDefined();
  });

  it("tier: only taken +1 (nothing is sold yet), same last-ticket guard", () => {
    const u = items[CLAIM_ITEM.tier].Update!;
    expect(u.UpdateExpression).toBe("SET #taken = #taken + :one");
    expect(u.ConditionExpression).toBe("#taken < #capacity");
    expect(u.ExpressionAttributeNames).toEqual({ "#taken": "taken", "#capacity": "capacity" });
  });

  it("ticket: held, with expiry, numeric ttl, GSI3 keys and refund deadline; no confirmedAt", () => {
    const put = items[CLAIM_ITEM.ticket].Put!;
    expect(put.Item).toMatchObject({
      ...ticketKey("e1", "u1"), ...ticketGsi1("u1", p.endsAt),
      status: "held", pricePaidCents: 10000, createdAt: p.now,
      holdExpiresAt: "2030-01-01T00:15:00.000Z", ttl: 1893457500,
      GSI3PK: "HOLD#e1", GSI3SK: "2030-01-01T00:15:00.000Z",
      refundableUntil: "2030-05-29T08:00:00.000Z",
    });
    expect(put.Item).not.toHaveProperty("confirmedAt");
    expect(Object.values(put.Item!).includes(undefined)).toBe(false);
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK) OR #status IN (:cancelled, :refunded)");
  });

  it("no refund deadline field when the policy is none", () => {
    const none = claimItems({ ...p, hold: { ...p.hold, refundableUntil: null } });
    expect(none[CLAIM_ITEM.ticket].Put!.Item).not.toHaveProperty("refundableUntil");
  });

  it("a free claim has no hold attributes", () => {
    const free = claimItems({ ...p, pricePaidCents: 0, hold: undefined })[CLAIM_ITEM.ticket].Put!.Item!;
    for (const k of ["holdExpiresAt", "ttl", "GSI3PK", "GSI3SK", "refundableUntil"]) expect(free).not.toHaveProperty(k);
    expect(free.status).toBe("confirmed");
  });
});
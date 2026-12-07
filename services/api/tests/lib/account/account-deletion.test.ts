import { describe, expect, it } from "vitest";
import {
  DELETED_NAME,
  isDemoAccount,
  memberDeleteItems,
  membershipRefusal,
  parseEmailParam,
  paymentRefusal,
  ticketDelete,
  ticketStep,
  tombstonePut,
  userIndexQuery,
  userPartitionQuery,
} from "../../../src/lib/account/account-deletion";
import { DIRECTOR_ROLE_ID } from "../../../src/lib/orgs/permissions";

type Item = Record<string, unknown>;
const NOW = "2030-06-01T00:00:00.000Z";
const FUTURE = "2030-07-01T10:00:00.000Z";
const PAST = "2030-05-01T10:00:00.000Z";
const event = (over: Item = {}): Item => ({ eventId: "e1", title: "Chess Night", status: "published", startsAt: FUTURE, ...over });
const ticket = (over: Item = {}): Item => ({ eventId: "e1", userId: "ana", tierId: "t1", status: "confirmed", pricePaidCents: 0, ...over });

describe("parseEmailParam", () => {
  it("lowercases and trims a valid email, also when URL-encoded", () => {
    expect(parseEmailParam(" Ana@Example.com ")).toBe("ana@example.com");
    expect(parseEmailParam("ana%40example.com")).toBe("ana@example.com");
  });

  it("anything else is null", () => {
    for (const raw of [undefined, "", "ana", "ana@", "a b@example.com", "%E0%A4%A"]) expect(parseEmailParam(raw), String(raw)).toBeNull();
  });
});

describe("isDemoAccount", () => {
  it("the five demo emails, in any case; anything else is not", () => {
    for (const e of ["admin@example.com", "director@example.com", "officer@example.com", "Student@Example.com", " student2@example.com "]) expect(isDemoAccount(e), e).toBe(true);
    for (const e of [undefined, null, "", "ana@example.com", "student3@example.com"]) expect(isDemoAccount(e), String(e)).toBe(false);
  });
});

describe("ticketStep", () => {
  it("a hold is released, at any time", () => {
    expect(ticketStep(ticket({ status: "held", pricePaidCents: 15000 }), event(), NOW)).toEqual({ action: "release" });
    expect(ticketStep(ticket({ status: "held", pricePaidCents: 15000 }), event({ startsAt: PAST }), NOW)).toEqual({ action: "release" });
  });

  it("a free ticket of an upcoming event is cancelled (its spot goes back on sale)", () => {
    expect(ticketStep(ticket(), event(), NOW)).toEqual({ action: "cancel" });
  });

  it("a paid ticket inside its refund window refuses, with the amount", () => {
    const step = ticketStep(ticket({ pricePaidCents: 15000, refundableUntil: FUTURE, paymentId: "p1" }), event(), NOW);
    expect(step).toEqual({ action: "refuse", reason: "The ticket to Chess Night can still be cancelled for a refund of PHP 150.00. Cancel it first, or wait until its refund window ends." });
  });

  it("a refund on its way refuses", () => {
    const step = ticketStep(ticket({ status: "refund_pending", pricePaidCents: 15000 }), event(), NOW);
    expect(step.action).toBe("refuse");
    expect((step as { reason: string }).reason).toMatch(/refund for the ticket to Chess Night is still on its way/);
  });

  it("a confirmed ticket of a recalled event refuses (the recall has not reached it yet)", () => {
    const step = ticketStep(ticket({ pricePaidCents: 15000 }), event({ status: "recalled" }), NOW);
    expect((step as { reason: string }).reason).toMatch(/Chess Night was recalled/);
  });

  it("everything else is deleted: paid with no refund left, past, checked in, cancelled, refunded, event gone", () => {
    const cases: [Item, Item | undefined][] = [
      [ticket({ pricePaidCents: 15000, paymentId: "p1" }), event()], // no refund policy
      [ticket({ pricePaidCents: 15000, paymentId: "p1", refundableUntil: PAST }), event()], // window over
      [ticket(), event({ startsAt: PAST })],
      [ticket({ checkedInAt: PAST }), event()],
      [ticket({ status: "cancelled" }), event()],
      [ticket({ status: "refunded", pricePaidCents: 15000 }), event({ status: "recalled" })],
      [ticket(), undefined],
    ];
    for (const [t, e] of cases) expect(ticketStep(t, e, NOW), JSON.stringify(t)).toEqual({ action: "delete" });
  });
});

describe("membershipRefusal", () => {
  const fee = { paymentId: "p1", purpose: "membership", status: "paid", amountCents: 10000, refundableUntil: FUTURE };

  it("an approved Director refuses", () => {
    expect(membershipRefusal({ status: "approved", roleId: DIRECTOR_ROLE_ID }, undefined, NOW)?.("Chess Club")).toBe(
      "The account is the Director of Chess Club. The admin must set another Director first."
    );
  });

  it("a fee that can still be refunded refuses, with the amount", () => {
    expect(membershipRefusal({ status: "approved", lastPaymentId: "p1" }, fee, NOW)?.("Chess Club")).toBe(
      "The membership fee of PHP 100.00 for Chess Club can still be refunded. Refund it first, or wait until its refund window ends."
    );
  });

  it("no refusal: a plain member, a fee past its window or already being refunded, any other status", () => {
    expect(membershipRefusal({ status: "approved" }, undefined, NOW)).toBeNull();
    expect(membershipRefusal({ status: "approved", lastPaymentId: "p1" }, { ...fee, refundableUntil: PAST }, NOW)).toBeNull();
    expect(membershipRefusal({ status: "approved", lastPaymentId: "p1", refundRequestedAt: PAST }, fee, NOW)).toBeNull();
    for (const status of ["pending", "rejected", "removed"]) expect(membershipRefusal({ status, lastPaymentId: "p1" }, fee, NOW)).toBeNull();
  });
});

describe("paymentRefusal", () => {
  it("only a settled payment (paid or refunded) lets the deletion go on", () => {
    expect(paymentRefusal({ status: "paid", amountCents: 15000 })).toBeNull();
    expect(paymentRefusal({ status: "refunded", amountCents: 15000 })).toBeNull();
    for (const status of ["needs_refund", "refunding", "refund_failed"]) {
      expect(paymentRefusal({ status, amountCents: 15000 })).toBe("A refund of PHP 150.00 is still on its way. Try again once it has arrived.");
    }
  });
});

describe("tombstonePut", () => {
  it("replaces the profile with the user id, the deleted name and who deleted it, once", () => {
    const put = tombstonePut({ userId: "ana", by: "admin1", now: NOW });
    expect(put.Item).toEqual({ PK: "USER#ana", SK: "PROFILE", userId: "ana", name: DELETED_NAME, deletedAt: NOW, deletedBy: "admin1" });
    expect(put.ConditionExpression).toBe("attribute_not_exists(#deletedAt)");
    expect(put.Item).not.toHaveProperty("email");
    expect(put.Item).not.toHaveProperty("status");
  });
});

describe("ticketDelete", () => {
  it("deletes the ticket only in the state it was judged in", () => {
    expect(ticketDelete({ eventId: "e1", userId: "ana", status: "confirmed" })).toMatchObject({
      Key: { PK: "EVENT#e1", SK: "TICKET#ana" },
      ConditionExpression: "#status = :seen",
      ExpressionAttributeValues: { ":seen": "confirmed" },
    });
  });
});

describe("memberDeleteItems", () => {
  const actor = { id: "ana", name: "Ana Reyes" };

  it("deletes the membership (same status, not the Director, no refund asked) with its org's log entry", () => {
    const items = memberDeleteItems({ member: { orgId: "o1", userId: "ana", name: "Ana Reyes", status: "approved", roleId: "r1" }, actor, now: NOW });
    expect(items).toHaveLength(2);
    const del = items[0].Delete!;
    expect(del.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#ana" });
    expect(del.ConditionExpression).toBe("#status = :status AND (attribute_not_exists(#roleId) OR #roleId <> :director) AND attribute_not_exists(#requested)");
    expect(del.ExpressionAttributeValues).toEqual({ ":status": "approved", ":director": DIRECTOR_ROLE_ID });
    const log = items[1].Put!.Item as Item;
    expect(log).toMatchObject({ orgId: "o1", action: "member.account_deleted", actorId: "ana", actorName: "Ana Reyes", userId: "ana", targetName: "Ana Reyes", details: { memberStatus: "approved", roleId: "r1" } });
    expect(String(log.PK)).toBe("ORGLOG#o1");
  });

  it("a fee refund already asked for must still be the same one", () => {
    const items = memberDeleteItems({ member: { orgId: "o1", userId: "ana", status: "approved", refundRequestedAt: PAST }, actor, now: NOW });
    const del = items[0].Delete!;
    expect(del.ConditionExpression).toContain("#requested = :requested");
    expect(del.ExpressionAttributeValues).toMatchObject({ ":requested": PAST });
    expect((items[1].Put!.Item as Item).details).toEqual({ memberStatus: "approved" });
  });
});

describe("queries", () => {
  it("the user's GSI1 list and own partition", () => {
    expect(userIndexQuery("ana")).toMatchObject({ IndexName: "GSI1", KeyConditionExpression: "#pk = :pk", ExpressionAttributeValues: { ":pk": "USER#ana" } });
    expect(userIndexQuery("ana", { a: 1 }).ExclusiveStartKey).toEqual({ a: 1 });
    const q = userPartitionQuery("ana");
    expect(q).toMatchObject({ KeyConditionExpression: "#pk = :pk", ProjectionExpression: "#pk, #sk", ConsistentRead: true, ExpressionAttributeValues: { ":pk": "USER#ana" } });
    expect(q).not.toHaveProperty("IndexName");
  });
});

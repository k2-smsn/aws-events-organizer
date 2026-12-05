import { describe, expect, it } from "vitest";
import { paymentKey } from "../src/lib/keys";
import type { UpdateInput } from "../src/lib/ddb-types";
import {
  DECIDE_ITEM, decideMembershipItems, RENEW_ITEM, renewItems, MEMBERSHIP_CONFIRM_ITEM, MEMBERSHIP_REFUND_ITEM, membershipConfirmFailure, membershipConfirmItems, membershipRefundItems, START_MEMBERSHIP_ITEM,
  startMembershipPaymentItems,
} from "../src/lib/membership-items";
import { unaliasedReserved } from "./reserved-words";

const NOW = "2030-01-01T00:10:00.000Z";
const F = "ConditionalCheckFailed";
const upd = (item: { Update?: unknown } | undefined) => item!.Update as UpdateInput;

describe("startMembershipPaymentItems", () => {
  const items = startMembershipPaymentItems({ paymentId: "p1", orgId: "o1", userId: "u1", amountCents: 25000, termId: "t2", termEndsAt: "2030-06-01T00:00:00.000Z", now: NOW });

  it("creates a pending MEMBERSHIP payment holding the amount and the term (id and end) it charged", () => {
    const put = items[START_MEMBERSHIP_ITEM.payment]!.Put!;
    expect({ PK: put.Item!.PK, SK: put.Item!.SK }).toEqual(paymentKey("p1"));
    expect(put.Item).toMatchObject({ purpose: "membership", status: "pending", amountCents: 25000, orgId: "o1", userId: "u1", termId: "t2", termEndsAt: "2030-06-01T00:00:00.000Z" });
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK)");
  });
  it("links it to an approved member who has not paid for this term and has no fresh unpaid payment", () => {
    const m = upd(items[START_MEMBERSHIP_ITEM.member]);
    expect(m.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(m.ConditionExpression).toBe("#status = :approved AND (attribute_not_exists(#paidTerm) OR #paidTerm <> :termId) AND (attribute_not_exists(#pending) OR #pendingAt < :staleBefore)");
    expect(m.ExpressionAttributeValues).toMatchObject({ ":paymentId": "p1", ":approved": "approved", ":termId": "t2", ":staleBefore": "2029-12-31T23:10:00.000Z" });
  });
});

describe("membershipConfirmItems", () => {
  const items = membershipConfirmItems({ paymentId: "p1", orgId: "o1", userId: "u1", termId: "t2", paymongoPaymentId: "pay_1", checkoutSessionId: "cs_1", now: NOW });

  it("keeps the three items in the order MEMBERSHIP_CONFIRM_ITEM names", () => {
    expect(items).toHaveLength(3);
    expect(upd(items[MEMBERSHIP_CONFIRM_ITEM.payment]).Key).toEqual(paymentKey("p1"));
    expect(upd(items[MEMBERSHIP_CONFIRM_ITEM.member]).Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(items[MEMBERSHIP_CONFIRM_ITEM.org]!.ConditionCheck!.Key).toEqual({ PK: "ORG#o1", SK: "META" });
  });
  it("payment: pending -> paid, with PayMongo's ids and the GSI2 lookup key", () => {
    const p = upd(items[0]);
    expect(p.ConditionExpression).toBe("#status = :pending");
    expect(p.ExpressionAttributeValues).toMatchObject({ ":paid": "paid", ":pmPaymentId": "pay_1", ":gsi2pk": "PAYID#pay_1" });
  });
  it("member: only an approved member of THIS payment joins and pays the term, and the link is removed", () => {
    const m = upd(items[1]);
    expect(m.UpdateExpression).toBe("SET #joined = :termId, #paidTerm = :termId, #last = :paymentId, #paidAt = :now REMOVE #pending, #pendingAt");
    expect(m.ConditionExpression).toBe("#status = :approved AND #pending = :paymentId");
    expect(m.ExpressionAttributeNames).toMatchObject({ "#joined": "joinedTermId", "#paidTerm": "paidTermId" });
    expect(m.ExpressionAttributeValues).toMatchObject({ ":termId": "t2", ":paymentId": "p1" });
  });
  it("org: still active AND still running the term that was charged (else the payment is refunded)", () => {
    const c = items[2]!.ConditionCheck!;
    expect(c.ConditionExpression).toBe("#status = :active AND #term = :termId");
    expect(c.ExpressionAttributeValues).toEqual({ ":active": "active", ":termId": "t2" });
  });
  it("membershipConfirmFailure: duplicate first, then no_membership, otherwise a conflict", () => {
    expect(membershipConfirmFailure([F, "None", "None"])).toBe("duplicate");
    expect(membershipConfirmFailure([F, F, F])).toBe("duplicate");
    expect(membershipConfirmFailure(["None", F, "None"])).toBe("no_membership");
    expect(membershipConfirmFailure(["None", "None", F])).toBe("no_membership");
    expect(membershipConfirmFailure(["None", "None", "None"])).toBe("conflict");
    expect(membershipConfirmFailure([undefined, undefined, undefined])).toBe("conflict");
  });
});

describe("membershipRefundItems", () => {
  const items = membershipRefundItems({ orgId: "o1", userId: "u1", paymentId: "p1", now: NOW });
  it("flags the payment as a membership refund and marks the member's request, once", () => {
    expect(items).toHaveLength(2);
    const pay = upd(items[MEMBERSHIP_REFUND_ITEM.payment]);
    expect(pay.ConditionExpression).toBe("#status = :paid");
    expect(pay.ExpressionAttributeValues).toMatchObject({ ":needs": "needs_refund", ":kind": "membership", ":reason": "membership_refund", ":gsi1pk": "PAYMENTS#needs_refund" });
    const member = upd(items[MEMBERSHIP_REFUND_ITEM.member]);
    expect(member.ConditionExpression).toBe("#last = :paymentId AND attribute_not_exists(#requested)");
  });
});

describe("decideMembershipItems", () => {
  const base = { orgId: "o1", userId: "u1", by: "officer1", now: NOW };

  it("member: only a pending application can be decided (status aliased)", () => {
    const items = decideMembershipItems({ ...base, status: "approved", orgName: "Robotics Club" });
    expect(items).toHaveLength(2);
    const m = upd(items[DECIDE_ITEM.member]);
    expect(m.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(m.UpdateExpression).toBe("SET #s = :new, decidedAt = :now, decidedBy = :by");
    expect(m.ConditionExpression).toBe("#s = :pending");
    expect(m.ExpressionAttributeNames).toEqual({ "#s": "status" });
    expect(m.ExpressionAttributeValues).toEqual({ ":new": "approved", ":pending": "pending", ":now": NOW, ":by": "officer1" });
  });
  it("an approval into an org with a fee writes the same decision (no paid term yet), and its note says to pay", () => {
    const items = decideMembershipItems({ ...base, status: "approved", orgName: "Robotics Club", feeDue: true });
    const m = upd(items[DECIDE_ITEM.member]);
    expect(m.UpdateExpression).toBe("SET #s = :new, decidedAt = :now, decidedBy = :by");
    expect(items[DECIDE_ITEM.note]!.Put!.Item!.body).toBe("Your application to Robotics Club was approved. Pay the membership fee to become an active member.");
  });
  it("an approval while a term runs also joins it", () => {
    const m = upd(decideMembershipItems({ ...base, status: "approved", termId: "t2" })[DECIDE_ITEM.member]);
    expect(m.UpdateExpression).toBe("SET #s = :new, decidedAt = :now, decidedBy = :by, #joined = :termId");
    expect(m.ExpressionAttributeNames).toEqual({ "#s": "status", "#joined": "joinedTermId" });
    expect(m.ExpressionAttributeValues).toMatchObject({ ":termId": "t2" });
  });
  it("note: in the student's own partition, pointing at the org, with the decision's wording", () => {
    const approved = decideMembershipItems({ ...base, status: "approved", orgName: "Robotics Club" })[DECIDE_ITEM.note]!.Put!;
    expect(approved.Item).toMatchObject({ PK: "USER#u1", kind: "membership_approved", orgId: "o1", createdAt: NOW, body: "Your application to Robotics Club was approved." });
    expect(approved.Item).not.toHaveProperty("eventId");
    expect(approved.Item!.SK).toMatch(/^NOTIF#2030-01-01T00:10:00\.000Z-[0-9a-f]{8}$/);
    expect(approved.ConditionExpression).toBe("attribute_not_exists(PK)");
    const rejected = decideMembershipItems({ ...base, status: "rejected" })[DECIDE_ITEM.note]!.Put!;
    expect(rejected.Item).toMatchObject({ kind: "membership_rejected", body: "Your application to the org was not approved." });
    expect(Object.values(rejected.Item!).includes(undefined)).toBe(false);
  });
});

describe("renewItems", () => {
  const items = renewItems({ orgId: "o1", userId: "u1", termId: "t2", now: NOW });
  it("keeps the two items in the order RENEW_ITEM names", () => {
    expect(items).toHaveLength(2);
    expect(upd(items[RENEW_ITEM.member]).Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(items[RENEW_ITEM.org]!.ConditionCheck!.Key).toEqual({ PK: "ORG#o1", SK: "META" });
  });
  it("member: an approved member joins the term, once", () => {
    const m = upd(items[RENEW_ITEM.member]);
    expect(m.UpdateExpression).toBe("SET #joined = :termId, #renewedAt = :now");
    expect(m.ConditionExpression).toBe("#status = :approved AND (attribute_not_exists(#joined) OR #joined <> :termId)");
    expect(m.ExpressionAttributeValues).toEqual({ ":termId": "t2", ":now": NOW, ":approved": "approved" });
  });
  it("org: still active, still this term, still running, still free", () => {
    const c = items[RENEW_ITEM.org]!.ConditionCheck!;
    expect(c.ConditionExpression).toBe("#status = :active AND #term = :termId AND #ends > :now AND (attribute_not_exists(#fee) OR #fee = :zero)");
    expect(c.ExpressionAttributeValues).toEqual({ ":active": "active", ":termId": "t2", ":now": NOW, ":zero": 0 });
  });
});

describe("every membership expression aliases DynamoDB reserved words", () => {
  it("has no bare reserved word", () => {
    const all: UpdateInput[] = [
      ...startMembershipPaymentItems({ paymentId: "p", orgId: "o", userId: "u", amountCents: 2000, termId: "t", termEndsAt: NOW, now: NOW }).map((i) => (i.Put ?? i.Update) as UpdateInput),
      ...membershipConfirmItems({ paymentId: "p", orgId: "o", userId: "u", termId: "t", paymongoPaymentId: "pay_1", checkoutSessionId: "cs", now: NOW }).map((i) => (i.Update ?? i.ConditionCheck) as UpdateInput),
      ...membershipRefundItems({ orgId: "o", userId: "u", paymentId: "p", now: NOW }).map((i) => i.Update as UpdateInput),
      upd(decideMembershipItems({ orgId: "o", userId: "u", status: "approved", by: "x", now: NOW, feeDue: true, termId: "t" })[DECIDE_ITEM.member]),
      ...renewItems({ orgId: "o", userId: "u", termId: "t", now: NOW }).map((i) => (i.Update ?? i.ConditionCheck) as UpdateInput),
    ];
    for (const part of all) {
      for (const key of ["UpdateExpression", "ConditionExpression"] as const) {
        const expr = part[key];
        if (typeof expr === "string") expect(unaliasedReserved(expr), expr).toEqual([]);
      }
    }
  });
});

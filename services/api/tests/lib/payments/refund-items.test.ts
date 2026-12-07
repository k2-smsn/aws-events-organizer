import { describe, expect, it } from "vitest";
import { paymentKey } from "../../../src/lib/core/keys";
import {
  claimUpdate, FINALIZE_ITEM, kindOf, MAX_REFUND_ATTEMPTS, MEMBERSHIP_FINALIZE_ITEM, membershipRefundedItems, needsRefundQuery, paymentOnlyRefundedItems, queuedUpdate, RECALL_REFUND_ITEM, recallRefundItems, refundErrorNote,
  paymentIdFoundUpdate, refundFailedUpdate, refundStatusUpdate, REQUEST_ITEM, requeueClaimUpdate, RETRY_CLAIM_MS, saleRefundedItems, STALE_CLAIM_MS, staleClaimsQuery, studentRefundItems,
} from "../../../src/lib/payments/refund-items";
import type { UpdateInput } from "../../../src/lib/core/ddb-types";
import { unaliasedReserved } from "../../helpers/reserved-words";

const NOW = "2030-01-01T00:10:00.000Z";
const ids = { eventId: "e1", userId: "u1", paymentId: "p1", eventTitle: "Gala", amountCents: 15000, now: NOW };
const upd = (item: { Update?: unknown } | undefined) => item!.Update as UpdateInput;
// The writes that carry expressions (the note is a Put with none).
const expressionsOf = (items: { Update?: unknown; ConditionCheck?: unknown }[]) => items.filter((i) => i.Update ?? i.ConditionCheck).map((i) => (i.Update ?? i.ConditionCheck) as UpdateInput);

describe("studentRefundItems", () => {
  const items = studentRefundItems(ids);

  it("keeps the four items in the order REQUEST_ITEM names", () => {
    expect(items).toHaveLength(4);
    expect(upd(items[REQUEST_ITEM.ticket]).Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(upd(items[REQUEST_ITEM.payment]).Key).toEqual(paymentKey("p1"));
    expect(items[REQUEST_ITEM.event]!.ConditionCheck!.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(items[REQUEST_ITEM.note]!.Put).toBeDefined();
  });
  it("note: \"ticket cancelled\" with the refund amount, for the student's own partition", () => {
    expect(items[REQUEST_ITEM.note]!.Put!.Item).toMatchObject({
      PK: "USER#u1",
      kind: "ticket_cancelled",
      body: "You cancelled your ticket for Gala. Your refund of PHP 150.00 is on its way.",
      eventId: "e1",
    });
  });
  it("ticket: only a confirmed paid ticket of THIS payment, inside the window, becomes refund_pending", () => {
    const t = upd(items[0]);
    expect(t.UpdateExpression).toBe("SET #status = :pending, #refundPendingAt = :now");
    expect(t.ConditionExpression).toBe("#status = :confirmed AND #price > :zero AND #paymentId = :paymentId AND #refundableUntil >= :now AND attribute_not_exists(#checkedInAt)");
    expect(t.ExpressionAttributeValues).toMatchObject({ ":pending": "refund_pending", ":paymentId": "p1" });
    expect(t.ExpressionAttributeNames).toHaveProperty("#refundableUntil", "refundableUntil");
    expect(t.ExpressionAttributeNames).toHaveProperty("#checkedInAt", "checkedInAt");
  });
  it("payment: paid -> needs_refund as a SALE refund, listed for the sweeper", () => {
    const p = upd(items[1]);
    expect(p.ConditionExpression).toBe("#status = :paid");
    expect(p.ExpressionAttributeValues).toMatchObject({ ":needs": "needs_refund", ":reason": "student_cancel", ":kind": "sale", ":gsi1pk": "PAYMENTS#needs_refund" });
  });
  it("event: still published and not started", () => {
    expect(items[2]!.ConditionCheck!.ConditionExpression).toBe("#status = :published AND #startsAt > :now");
  });
});

describe("recallRefundItems", () => {
  const items = recallRefundItems(ids);
  it("three items: the ticket, its payment and the note, with no window and no event check", () => {
    expect(items).toHaveLength(3);
    const t = upd(items[RECALL_REFUND_ITEM.ticket]);
    expect(t.ConditionExpression).toBe("#status = :confirmed AND #price > :zero AND #paymentId = :paymentId");
    expect(t.ExpressionAttributeNames).not.toHaveProperty("#refundableUntil");
    expect(t.ExpressionAttributeNames).not.toHaveProperty("#checkedInAt"); // a recall refunds everyone, checked in or not
    expect(upd(items[RECALL_REFUND_ITEM.payment]).ExpressionAttributeValues).toMatchObject({ ":reason": "event_recalled", ":kind": "sale" });
  });
  it("note: \"event recalled\" saying the refund has started", () => {
    expect(items[RECALL_REFUND_ITEM.note]!.Put!.Item).toMatchObject({
      PK: "USER#u1",
      kind: "event_recalled",
      body: "Gala was recalled by its organizers. Your refund of PHP 150.00 has started.",
    });
  });
});

describe("the sweeper and the worker's claim", () => {
  it("lists the needs_refund partition of GSI1, one small page", () => {
    const q = needsRefundQuery();
    expect(q.IndexName).toBe("GSI1");
    expect(q.ExpressionAttributeValues).toEqual({ ":pk": "PAYMENTS#needs_refund" });
    expect(q.Limit).toBeGreaterThan(0);
  });
  it("queues a payment at most once per retry window, and only while it is waiting", () => {
    const u = queuedUpdate({ paymentId: "p1", now: NOW, retryBefore: "2030-01-01T00:00:00.000Z" });
    expect(u.ConditionExpression).toBe("#status = :needs AND (attribute_not_exists(#queuedAt) OR #queuedAt < :retryBefore)");
    expect(u.Key).toEqual(paymentKey("p1"));
  });
  it("claim: needs_refund (or a stale refunding) -> refunding, moved to the refunding list by claim time, attempts counted", () => {
    const u = claimUpdate({ paymentId: "p1", now: NOW, staleBefore: "x" });
    expect(u.ConditionExpression).toBe("#status = :needs OR (#status = :refunding AND #claimedAt < :staleBefore)");
    expect(u.UpdateExpression).toContain("#gsi1pk = :gsi1pk, #gsi1sk = :gsi1sk ADD #attempts :one");
    expect(u.UpdateExpression).not.toContain("REMOVE");
    expect(u.ExpressionAttributeValues).toMatchObject({ ":refunding": "refunding", ":needs": "needs_refund", ":gsi1pk": "PAYMENTS#refunding", ":gsi1sk": `${NOW}#p1` });
  });
  it("12h: the sweeper lists claims older than a time on the refunding list, one small page", () => {
    const q = staleClaimsQuery("2030-01-01T00:00:00.000Z");
    expect(q.IndexName).toBe("GSI1");
    expect(q.KeyConditionExpression).toBe("#pk = :pk AND #sk < :before");
    expect(q.ExpressionAttributeValues).toEqual({ ":pk": "PAYMENTS#refunding", ":before": "2030-01-01T00:00:00.000Z" });
    expect(q.Limit).toBeGreaterThan(0);
  });
  it("12h: a stale claim is queued again only while it is still that old claim, and at most once per retry window", () => {
    const u = requeueClaimUpdate({ paymentId: "p1", now: NOW, staleBefore: "s", retryBefore: "r" });
    expect(u.ConditionExpression).toBe("#status = :refunding AND #claimedAt < :staleBefore AND (attribute_not_exists(#queuedAt) OR #queuedAt < :retryBefore)");
    expect(u.UpdateExpression).toBe("SET #queuedAt = :now");
    expect(u.Key).toEqual(paymentKey("p1"));
  });
  it("12h: about 10 tries 10 minutes apart; a retry never takes over a live worker", () => {
    expect(MAX_REFUND_ATTEMPTS).toBe(10);
    expect(RETRY_CLAIM_MS).toBe(10 * 60_000);
    expect(RETRY_CLAIM_MS).toBeGreaterThan(STALE_CLAIM_MS);
  });
  it("12h: a refunded or refund_failed payment leaves the refunding list", () => {
    expect(upd(paymentOnlyRefundedItems({ paymentId: "p1", refundId: "r", refundStatus: "pending", now: NOW })[0]).UpdateExpression).toContain("REMOVE #gsi1pk, #gsi1sk");
    expect(refundFailedUpdate({ paymentId: "p1", reason: "r", now: NOW }).UpdateExpression).toMatch(/ REMOVE #gsi1pk, #gsi1sk$/);
    expect(refundFailedUpdate({ paymentId: "p1", reason: "r", now: NOW, refundId: "x", refundStatus: "failed" }).UpdateExpression).toMatch(/ REMOVE #gsi1pk, #gsi1sk$/);
  });
  it("a stale claim is shorter than the queue's 90 s visibility and longer than the worker's 15 s timeout", () => {
    expect(STALE_CLAIM_MS).toBeLessThan(90_000);
    expect(STALE_CLAIM_MS).toBeGreaterThan(15_000);
  });
});

describe("recording a refund", () => {
  const base = { paymentId: "p1", refundId: "ref_1", refundStatus: "pending", now: NOW };

  it("a SALE: payment refunded, ticket refunded, the seat given back (taken and sold - 1)", () => {
    const items = saleRefundedItems({ ...base, eventId: "e1", userId: "u1", tierId: "t1", eventTitle: "Gala", amountCents: 15000 });
    expect(items).toHaveLength(4);
    const [pay, ticket, tier] = [upd(items[FINALIZE_ITEM.payment]), upd(items[FINALIZE_ITEM.ticket]), upd(items[FINALIZE_ITEM.tier])];
    expect(pay.ConditionExpression).toBe("#status = :refunding");
    expect(pay.ExpressionAttributeValues).toMatchObject({ ":refunded": "refunded", ":refundStatus": "pending", ":refundId": "ref_1" });
    expect(ticket.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(ticket.ConditionExpression).toBe("#status = :pending AND #paymentId = :paymentId");
    expect(tier.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(tier.UpdateExpression).toBe("SET #taken = #taken - :one, #sold = #sold - :one");
    expect(tier.ConditionExpression).toBe("#taken >= :one AND #sold >= :one");
    expect(items[FINALIZE_ITEM.note]!.Put!.Item).toMatchObject({
      PK: "USER#u1",
      kind: "refund_sent",
      body: "Your refund of PHP 150.00 for Gala was sent. It can take a few days to show in your account.",
      eventId: "e1",
    });
  });
  it("a SALE without a known event title still gives a note, with the plain wording", () => {
    const items = saleRefundedItems({ ...base, eventId: "e1", userId: "u1", tierId: "t1", amountCents: 15000 });
    expect(items[FINALIZE_ITEM.note]!.Put!.Item!.body).toBe("Your refund of PHP 150.00 for the event was sent. It can take a few days to show in your account.");
  });
  it("an ORPHAN touches only the payment; no refund id is written when PayMongo gave none", () => {
    const items = paymentOnlyRefundedItems({ ...base, refundId: null });
    expect(items).toHaveLength(1);
    const pay = upd(items[0]);
    expect(pay.UpdateExpression).not.toContain("refundId");
    expect(pay.ExpressionAttributeNames).not.toHaveProperty("#refundId");
  });
  it("a failure keeps PayMongo's refund id and status when it gave them", () => {
    const withAnswer = refundFailedUpdate({ paymentId: "p1", reason: "r", now: NOW, refundId: "ref_1", refundStatus: "failed" });
    expect(withAnswer.UpdateExpression).toContain("#refundId = :refundId, #refundStatus = :refundStatus");
    expect(withAnswer.ExpressionAttributeValues).toMatchObject({ ":refundId": "ref_1", ":refundStatus": "failed" });
    expect(refundFailedUpdate({ paymentId: "p1", reason: "r", now: NOW }).UpdateExpression).not.toContain("refundId");
  });
  it("a pay id found by asking PayMongo is stored with the GSI2 lookup key", () => {
    const u = paymentIdFoundUpdate({ paymentId: "p1", paymongoPaymentId: "pay_9", now: NOW });
    expect(u.ExpressionAttributeValues).toMatchObject({ ":pmPaymentId": "pay_9", ":gsi2pk": "PAYID#pay_9", ":gsi2sk": "PAYMENT" });
    expect(u.Key).toEqual(paymentKey("p1"));
  });
  it("failed and error-note updates", () => {
    expect(refundFailedUpdate({ paymentId: "p1", reason: "r", now: NOW }).ConditionExpression).toBe("#status = :refunding");
    expect(refundErrorNote({ paymentId: "p1", message: "x".repeat(500), now: NOW }).ExpressionAttributeValues[":message"]).toHaveLength(300);
  });
  it("a later refund status: failed flips a refunded payment, other statuses only record themselves", () => {
    const failed = refundStatusUpdate({ paymentId: "p1", refundStatus: "failed", now: NOW });
    expect(failed.UpdateExpression).toContain("#status = :failed");
    expect(failed.ConditionExpression).toBe("#status = :refunded");
    const ok = refundStatusUpdate({ paymentId: "p1", refundStatus: "succeeded", now: NOW });
    expect(ok.UpdateExpression).not.toContain("#status =");
    expect(ok.ConditionExpression).toBe("#status = :refunded OR #status = :failed");
  });
  it("a MEMBERSHIP fee: payment refunded and the term ends now, only if it is still the member's last payment", () => {
    const items = membershipRefundedItems({ ...base, orgId: "o1", userId: "u1", amountCents: 25000, orgName: "Chess Club" });
    expect(items).toHaveLength(3);
    expect(upd(items[MEMBERSHIP_FINALIZE_ITEM.payment]).ConditionExpression).toBe("#status = :refunding");
    const member = upd(items[MEMBERSHIP_FINALIZE_ITEM.member]);
    expect(member.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(member.UpdateExpression).toBe("REMOVE #paidTerm, #last, #requested"); // no paid term: not active, and no "ended" note later
    expect(member.ConditionExpression).toBe("#last = :paymentId");
    // 12e: the student is told the fee went back
    expect(items[MEMBERSHIP_FINALIZE_ITEM.note]!.Put!.Item).toMatchObject({
      PK: "USER#u1",
      kind: "fee_refund_sent",
      body: "Your membership fee of PHP 250.00 for Chess Club was refunded. It can take a few days to show in your account.",
      orgId: "o1",
    });
    const unnamed = membershipRefundedItems({ ...base, orgId: "o1", userId: "u1", amountCents: 25000 });
    expect(unnamed[MEMBERSHIP_FINALIZE_ITEM.note]!.Put!.Item!.body).toContain("for the org was refunded");
  });
  it("kindOf: only an explicit 'sale' or 'membership' counts; an older flagged payment is an orphan", () => {
    expect(kindOf({ refundKind: "sale" })).toBe("sale");
    expect(kindOf({ refundKind: "membership" })).toBe("membership");
    expect(kindOf({ refundKind: "orphan" })).toBe("orphan");
    expect(kindOf({})).toBe("orphan");
  });
});

describe("every refund expression aliases DynamoDB reserved words", () => {
  it("has no bare reserved word", () => {
    const all: UpdateInput[] = [
      ...expressionsOf(studentRefundItems(ids)),
      ...expressionsOf(recallRefundItems(ids)),
      queuedUpdate({ paymentId: "p", now: NOW, retryBefore: NOW }),
      claimUpdate({ paymentId: "p", now: NOW, staleBefore: NOW }),
      requeueClaimUpdate({ paymentId: "p", now: NOW, staleBefore: NOW, retryBefore: NOW }),
      staleClaimsQuery(NOW) as unknown as UpdateInput,
      refundFailedUpdate({ paymentId: "p", reason: "r", now: NOW }),
      ...expressionsOf(saleRefundedItems({ paymentId: "p", refundId: "r", refundStatus: "pending", now: NOW, eventId: "e", userId: "u", tierId: "t", amountCents: 100 })),
      refundFailedUpdate({ paymentId: "p", reason: "r", now: NOW, refundId: "ref", refundStatus: "failed" }),
      paymentIdFoundUpdate({ paymentId: "p", paymongoPaymentId: "pay_1", now: NOW }),
      refundErrorNote({ paymentId: "p", message: "m", now: NOW }),
      refundStatusUpdate({ paymentId: "p", refundStatus: "failed", now: NOW }),
      ...membershipRefundedItems({ paymentId: "p", orgId: "o", userId: "u", amountCents: 100, refundId: "r", refundStatus: "pending", now: NOW }).flatMap((i) => (i.Update ? [i.Update as UpdateInput] : [])),
    ];
    for (const part of all) {
      for (const key of ["UpdateExpression", "ConditionExpression", "KeyConditionExpression", "ProjectionExpression"] as const) {
        const expr = (part as Record<string, unknown>)[key];
        if (typeof expr === "string") expect(unaliasedReserved(expr), expr).toEqual([]);
      }
    }
  });
});

import { describe, expect, it } from "vitest";
import { needsRefundGsi1, paymentKey } from "../../../src/lib/core/keys";
import { confirmFailure, confirmItems, CONFIRM_ITEM, extraPaymentUpdate, NEEDS_REFUND_ITEM, needsRefundItems, needsRefundUpdate, refundFlagParts, sessionSavedUpdate, startPaymentItems, START_ITEM } from "../../../src/lib/payments/payment-items";
import { unaliasedReserved } from "../../helpers/reserved-words";

const NOW = "2030-01-01T00:10:00.000Z";
const F = "ConditionalCheckFailed";

describe("transaction items", () => {
  const start = startPaymentItems({ paymentId: "p1", eventId: "e1", orgId: "o1", userId: "u1", tierId: "t1", amountCents: 15000, holdExpiresAt: "h", now: NOW });
  const confirm = confirmItems({ paymentId: "p1", eventId: "e1", userId: "u1", tierId: "t1", paymongoPaymentId: "pay_1", checkoutSessionId: "cs_1", eventTitle: "Intramurals Night", now: NOW });

  it("start: creates a pending payment and links it to the same live hold, once", () => {
    const put = start[START_ITEM.payment]!.Put!;
    expect({ PK: put.Item!.PK, SK: put.Item!.SK }).toEqual(paymentKey("p1"));
    expect(put.Item).toMatchObject({ status: "pending", amountCents: 15000, userId: "u1", eventId: "e1", tierId: "t1" });
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK)");
    const upd = start[START_ITEM.ticket]!.Update!;
    expect(upd.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(upd.ConditionExpression).toContain("attribute_not_exists(#paymentId)");
    expect(upd.ExpressionAttributeValues).toMatchObject({ ":held": "held", ":seen": "h", ":paymentId": "p1" });
  });

  it("confirm: pays the payment, confirms the ticket, sells the slot, checks the event", () => {
    expect(confirm).toHaveLength(5);
    const [pay, ticket, tier, event] = [confirm[CONFIRM_ITEM.payment]!.Update!, confirm[CONFIRM_ITEM.ticket]!.Update!, confirm[CONFIRM_ITEM.tier]!.Update!, confirm[CONFIRM_ITEM.event]!.ConditionCheck!];
    expect(pay.Key).toEqual(paymentKey("p1"));
    expect(pay.ConditionExpression).toBe("#status = :pending");
    expect(pay.ExpressionAttributeValues).toMatchObject({ ":paid": "paid", ":pmPaymentId": "pay_1", ":sessionId": "cs_1" });
    expect(ticket.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(ticket.UpdateExpression).toContain("REMOVE #ttl, #gsi3pk, #gsi3sk");
    expect(ticket.ConditionExpression).toBe("#status = :held AND #paymentId = :paymentId");
    expect(tier.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(tier.UpdateExpression).toBe("SET #sold = #sold + :one");
    expect(tier.ConditionExpression).toBe("#sold < #taken");
    expect(event.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
  });

  it("confirm: also writes the student's \"ticket confirmed\" note, and a missing title gives the plain wording", () => {
    const note = confirm[CONFIRM_ITEM.note]!.Put!;
    expect(note.Item).toMatchObject({ PK: "USER#u1", kind: "ticket_confirmed", body: "Your ticket for Intramurals Night is confirmed.", eventId: "e1", createdAt: NOW });
    expect(note.Item!.SK).toMatch(/^NOTIF#2030-01-01T00:10:00\.000Z-[0-9a-f]{8}$/);
    const bare = confirmItems({ paymentId: "p1", eventId: "e1", userId: "u1", tierId: "t1", paymongoPaymentId: null, checkoutSessionId: null, now: NOW });
    expect(bare[CONFIRM_ITEM.note]!.Put!.Item!.body).toBe("Your ticket is confirmed.");
    expect(Object.values(bare[CONFIRM_ITEM.note]!.Put!.Item!).includes(undefined)).toBe(false);
  });

  it("confirm: leaves out the pay id and session id when the event did not carry them", () => {
    const bare = confirmItems({ paymentId: "p1", eventId: "e1", userId: "u1", tierId: "t1", paymongoPaymentId: null, checkoutSessionId: null, now: NOW });
    const pay = bare[0]!.Update!;
    expect(pay.UpdateExpression).toBe("SET #status = :paid, #paidAt = :now, #updatedAt = :now, #gsi3pk = :gsi3pk, #gsi3sk = :gsi3sk");
    expect(Object.keys(pay.ExpressionAttributeValues!).sort()).toEqual([":gsi3pk", ":gsi3sk", ":now", ":paid", ":pending"]);
  });

  it("confirmFailure: names the first thing that went wrong", () => {
    expect(confirmFailure([F, "None", "None", "None"])).toBe("duplicate");
    expect(confirmFailure([F, F, F, F])).toBe("duplicate");
    expect(confirmFailure(["None", F, "None", "None"])).toBe("no_hold");
    expect(confirmFailure(["None", F, "None", F])).toBe("no_hold");
    expect(confirmFailure(["None", "None", "None", F])).toBe("event_not_published");
    expect(confirmFailure(["None", "None", F, "None"])).toBe("counters");
    expect(confirmFailure(["None", "None", "None", "None"])).toBe("conflict");
    expect(confirmFailure([undefined, undefined, undefined, undefined])).toBe("conflict");
  });

  it("needsRefundUpdate: flags a pending payment and lists it on the sparse GSI1", () => {
    const u = needsRefundUpdate({ paymentId: "p1", userId: "u1", reason: "no_hold", paymongoPaymentId: "pay_1", checkoutSessionId: "cs_1", now: NOW });
    const gsi = needsRefundGsi1(NOW, "p1");
    expect(u.Key).toEqual(paymentKey("p1"));
    expect(u.ConditionExpression).toBe("#status = :pending");
    expect(u.ExpressionAttributeValues).toMatchObject({ ":needs": "needs_refund", ":reason": "no_hold", ":gsi1pk": gsi.GSI1PK, ":gsi1sk": gsi.GSI1SK, ":pmPaymentId": "pay_1" });
    expect(gsi.GSI1PK).toBe("PAYMENTS#needs_refund");
  });

  it("needsRefundItems: the same flag plus the student's note, in one transaction", () => {
    const flag = { paymentId: "p1", userId: "u1", reason: "no_hold" as const, paymongoPaymentId: "pay_1", checkoutSessionId: "cs_1", now: NOW };
    const items = needsRefundItems({ ...flag, eventId: "e1", eventTitle: "Gala" });
    expect(items).toHaveLength(2);
    expect(items[NEEDS_REFUND_ITEM.payment].Update).toEqual(needsRefundUpdate(flag));
    expect(items[NEEDS_REFUND_ITEM.note].Put!.Item).toMatchObject({
      PK: "USER#u1",
      kind: "payment_refunding",
      body: "Your payment for Gala arrived after your hold expired, so it is being refunded.",
      eventId: "e1",
      createdAt: NOW,
    });
    const bare = needsRefundItems({ ...flag, reason: "counters", eventId: "e1" });
    expect(bare[NEEDS_REFUND_ITEM.note].Put!.Item!.body).toBe("We could not confirm your ticket for the event, so your payment is being refunded.");
  });

  it("every expression aliases DynamoDB reserved words (status, ttl, ...)", () => {
    const all = [
      ...start.map((i) => i.Put ?? i.Update),
      ...confirm.map((i) => i.Update ?? i.ConditionCheck ?? i.Put),
      sessionSavedUpdate({ paymentId: "p", sessionId: "s", checkoutUrl: "u", now: NOW }),
      needsRefundUpdate({ paymentId: "p", userId: "u", reason: "counters", paymongoPaymentId: null, checkoutSessionId: null, now: NOW }),
      extraPaymentUpdate({ paymentId: "p", paymongoPaymentId: "pay_2", now: NOW }),
    ];
    for (const part of all) {
      for (const key of ["UpdateExpression", "ConditionExpression"] as const) {
        const expr = (part as Record<string, unknown>)[key];
        if (typeof expr === "string") expect(unaliasedReserved(expr), expr).toEqual([]);
      }
    }
  });
});

describe("PayMongo's pay_ id becomes a lookup key", () => {
  it("confirm and needs-refund both store GSI2 PAYID#<pay_id> so a refund update can find the payment", () => {
    const confirm = confirmItems({ paymentId: "p1", eventId: "e1", userId: "u1", tierId: "t1", paymongoPaymentId: "pay_1", checkoutSessionId: null, now: NOW })[0]!.Update!;
    expect(confirm.ExpressionAttributeValues).toMatchObject({ ":gsi2pk": "PAYID#pay_1", ":gsi2sk": "PAYMENT" });
    const flagged = needsRefundUpdate({ paymentId: "p1", userId: "u1", reason: "no_hold", paymongoPaymentId: "pay_1", checkoutSessionId: null, now: NOW });
    expect(flagged.ExpressionAttributeValues).toMatchObject({ ":gsi2pk": "PAYID#pay_1", ":gsi2sk": "PAYMENT" });
  });
  it("no pay_ id, no lookup key", () => {
    const confirm = confirmItems({ paymentId: "p1", eventId: "e1", userId: "u1", tierId: "t1", paymongoPaymentId: null, checkoutSessionId: null, now: NOW })[0]!.Update!;
    expect(Object.keys(confirm.ExpressionAttributeValues!)).not.toContain(":gsi2pk");
  });
});

describe("the student's payment history (12e)", () => {
  it("a paid payment and a payment flagged for a refund on arrival are both listed under MYPAY#userId, by arrival time", () => {
    const paid = confirmItems({ paymentId: "p1", eventId: "e1", userId: "u1", tierId: "t1", paymongoPaymentId: null, checkoutSessionId: null, now: NOW })[0]!.Update!;
    expect(paid.ExpressionAttributeValues).toMatchObject({ ":gsi3pk": "MYPAY#u1", ":gsi3sk": `${NOW}#p1` });
    expect(paid.UpdateExpression).toContain("#gsi3pk = :gsi3pk, #gsi3sk = :gsi3sk");
    const flagged = needsRefundUpdate({ paymentId: "p1", userId: "u1", reason: "no_hold", paymongoPaymentId: null, checkoutSessionId: null, now: NOW });
    expect(flagged.ExpressionAttributeValues).toMatchObject({ ":gsi3pk": "MYPAY#u1", ":gsi3sk": `${NOW}#p1` });
  });
  it("a ticket payment gets no refund window of its own (the ticket has it)", () => {
    const paid = confirmItems({ paymentId: "p1", eventId: "e1", userId: "u1", tierId: "t1", paymongoPaymentId: null, checkoutSessionId: null, now: NOW })[0]!.Update!;
    expect(paid.UpdateExpression).not.toContain("#until");
  });
});

describe("refundFlagParts", () => {
  it("an orphan payment (late or wrong amount) is flagged as an 'orphan'", () => {
    const u = needsRefundUpdate({ paymentId: "p1", userId: "u1", reason: "no_hold", paymongoPaymentId: null, checkoutSessionId: null, now: NOW });
    expect(u.ExpressionAttributeValues).toMatchObject({ ":kind": "orphan", ":reason": "no_hold" });
  });
  it("lists the payment on the sparse GSI1 partition, oldest first", () => {
    const flag = refundFlagParts({ paymentId: "p1", reason: "student_cancel", kind: "sale", now: NOW });
    expect(flag.values).toMatchObject({ ":needs": "needs_refund", ":kind": "sale", ":gsi1pk": "PAYMENTS#needs_refund", ":gsi1sk": `${NOW}#p1` });
  });
});

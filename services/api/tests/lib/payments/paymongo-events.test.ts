import { describe, expect, it } from "vitest";
import { describeShape, findPaymentId, parsePaidEvent, parseRefundEvent, peekEventNames } from "../../../src/lib/payments/paymongo-events";

describe("parsePaidEvent", () => {
  const session = { id: "cs_1", attributes: { reference_number: "pay-1", payments: [{ id: "pay_9", attributes: { amount: 15000 } }] } };
  const expected = { paymentRef: "pay-1", checkoutSessionId: "cs_1", paymongoPaymentId: "pay_9", amountCents: 15000 };

  it("reads the documented v2 shape", () => {
    expect(parsePaidEvent({ event_type: "send.webhook", data: { type: "checkout_session.payment.paid", data: session } })).toEqual(expected);
  });
  it("reads the older nested shape", () => {
    expect(parsePaidEvent({ data: { attributes: { type: "checkout_session.payment.paid", data: session } } })).toEqual(expected);
  });
  it("reads PayMongo's classic layout, where data.type is only the word 'event'", () => {
    const classic = { data: { id: "evt_1", type: "event", attributes: { type: "checkout_session.payment.paid", livemode: false, data: session } } };
    expect(parsePaidEvent(classic)).toEqual(expected);
    expect(parsePaidEvent({ data: { type: "event", attributes: { type: "payment.paid", data: session } } })).toBeNull();
  });
  it("copes with missing payment details", () => {
    const bare = { id: "cs_1", attributes: { reference_number: "pay-1" } };
    expect(parsePaidEvent({ data: { type: "checkout_session.payment.paid", data: bare } })).toEqual({
      paymentRef: "pay-1", checkoutSessionId: "cs_1", paymongoPaymentId: null, amountCents: null,
    });
  });
  it("ignores other events and unusable bodies", () => {
    expect(parsePaidEvent({ data: { type: "payment.failed", data: session } })).toBeNull();
    expect(parsePaidEvent({ data: { type: "checkout_session.payment.paid", data: { id: "x", attributes: {} } } })).toBeNull();
    expect(parsePaidEvent({ data: { type: "checkout_session.payment.paid" } })).toBeNull();
    for (const junk of [null, 5, "x", [], {}, { data: [] }]) expect(parsePaidEvent(junk)).toBeNull();
  });
  it("ignores a non-integer amount", () => {
    const odd = { id: "cs", attributes: { reference_number: "p", payments: [{ id: "pay_1", attributes: { amount: 10.5 } }] } };
    expect(parsePaidEvent({ data: { type: "checkout_session.payment.paid", data: odd } })?.amountCents).toBeNull();
  });
});

describe("describing an unknown body for the log", () => {
  it("shows key names and value types but never values", () => {
    const body = { data: { type: "event", attributes: { type: "payment.paid", billing: { email: "a@b.c", name: "Juan" }, list: [{ id: "x" }], n: 5, none: null } } };
    const out = describeShape(body);
    expect(out).toBe("{data:{type:string,attributes:{type:string,billing:{email:string,name:string},list:[{id:string}],n:number,none:null}}}");
    expect(out).not.toContain("a@b.c");
    expect(out).not.toContain("Juan");
  });
  it("stops at a safe depth and handles empties", () => {
    expect(describeShape({ a: {} })).toBe("{a:{}}");
    expect(describeShape([])).toBe("[]");
    let deep: unknown = "x";
    for (let i = 0; i < 12; i++) deep = { k: deep };
    expect(describeShape(deep)).toContain("{...}");
  });
  it("names the event(s) a body carries", () => {
    expect(peekEventNames({ data: { type: "event", attributes: { type: "payment.paid" } } })).toBe("event | payment.paid");
    expect(peekEventNames({ data: { type: "checkout_session.payment.paid" } })).toBe("checkout_session.payment.paid");
    expect(peekEventNames(null)).toBe("none");
    expect(peekEventNames({ data: {} })).toBe("none");
  });
});

describe("parseRefundEvent", () => {
  const refund = { id: "ref_1", type: "refund", attributes: { payment_id: "pay_1", status: "succeeded", amount: 15000 } };
  const expected = { paymongoPaymentId: "pay_1", refundId: "ref_1", status: "succeeded" };

  it("reads the classic layout whatever the event is called", () => {
    for (const name of ["payment.refund.updated", "payment.refunded", "refund.succeeded", "anything.else"]) {
      expect(parseRefundEvent({ data: { id: "evt_1", type: "event", attributes: { type: name, data: refund } } }), name).toEqual(expected);
    }
  });
  it("reads the other layout too", () => {
    expect(parseRefundEvent({ data: { type: "payment.refund.updated", data: refund } })).toEqual(expected);
  });
  it("ignores anything whose resource is not a refund, or lacks the payment id or status", () => {
    const session = { id: "cs_1", type: "checkout_session", attributes: { reference_number: "p" } };
    expect(parseRefundEvent({ data: { type: "event", attributes: { type: "checkout_session.payment.paid", data: session } } })).toBeNull();
    expect(parseRefundEvent({ data: { type: "event", attributes: { type: "x", data: { ...refund, attributes: { status: "pending" } } } } })).toBeNull();
    expect(parseRefundEvent({ data: { type: "event", attributes: { type: "x", data: { ...refund, attributes: { payment_id: "pay_1" } } } } })).toBeNull();
    for (const junk of [null, 5, [], {}, { data: {} }]) expect(parseRefundEvent(junk)).toBeNull();
  });
  it("a refund event is not a paid event, and a paid event is not a refund event", () => {
    const body = { data: { type: "event", attributes: { type: "payment.refund.updated", data: refund } } };
    expect(parsePaidEvent(body)).toBeNull();
    expect(peekEventNames(body)).toBe("event | payment.refund.updated");
  });
});

describe("findPaymentId", () => {
  it("finds a pay_ id wherever it sits", () => {
    expect(findPaymentId({ payments: [{ id: "pay_abc123" }] })).toBe("pay_abc123");
    expect(findPaymentId({ payment_intent: { attributes: { payments: [{ id: "pay_xyz" }] } } })).toBe("pay_xyz");
    expect(findPaymentId(["x", { deep: { deeper: "pay_999" } }])).toBe("pay_999");
  });
  it("only a string that really is a PayMongo payment id counts", () => {
    for (const v of [null, 5, "cs_123", "pay_", "xpay_123", "pay_12 34", { a: "pi_123", b: "ref_1" }, []]) expect(findPaymentId(v), JSON.stringify(v)).toBeNull();
  });
  it("gives up at a safe depth", () => {
    let deep: unknown = "pay_deep";
    for (let i = 0; i < 12; i++) deep = { k: deep };
    expect(findPaymentId(deep)).toBeNull();
  });
});

describe("the real paid event", () => {
  // The REAL "paid" event of a card payment (shape taken from the log of a real test payment, values replaced): the checkout
  // session inside it is a snapshot from before the payment was recorded, so payments is empty and paid_at is null. The payment
  // id is simply not in the event; the refund worker asks PayMongo for it when a refund is due.
  it("the real paid event has our reference number but no payment id (payments is empty)", () => {
    const real = {
      data: {
        id: "evt_1", type: "event",
        attributes: {
          type: "checkout_session.payment.paid", livemode: false,
          data: {
            id: "cs_1", type: "checkout_session",
            attributes: {
              status: "active", paid_at: null, payment_method_used: null, payments: [],
              payment_intent: { id: "pi_1", type: "payment_intent", attributes: { amount: 25000, status: "awaiting_payment_method", payments: [] } },
              reference_number: "our-payment-id", metadata: { orgId: "o1", paymentId: "our-payment-id", userId: "u1" },
            },
          },
          previous_data: {}, pending_webhooks: 1, created_at: null, updated_at: null,
        },
      },
    };
    expect(parsePaidEvent(real)).toEqual({ paymentRef: "our-payment-id", checkoutSessionId: "cs_1", paymongoPaymentId: null, amountCents: null });
  });
});

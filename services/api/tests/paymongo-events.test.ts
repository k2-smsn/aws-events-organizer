import { describe, expect, it } from "vitest";
import { describeShape, parsePaidEvent, peekEventNames } from "../src/lib/paymongo-events";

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

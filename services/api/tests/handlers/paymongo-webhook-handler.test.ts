import { beforeEach, describe, expect, it, vi } from "vitest";
import { computeSignature } from "../../src/lib/payments/paymongo-signature";

// The handler is tested as API Gateway would call it: the secret store and the payment processor are replaced.
const getSecret = vi.hoisted(() => vi.fn());
const processPaidEvent = vi.hoisted(() => vi.fn());
const processRefundEvent = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/secrets", () => ({ getSecret }));
vi.mock("../../src/lib/payments/payment-webhook", () => ({ processPaidEvent, processRefundEvent }));
import { handler } from "../../src/handlers/paymongo-webhook";

const SECRET = "whsk_test";
const PAID = JSON.stringify({
  data: { type: "checkout_session.payment.paid", data: { id: "cs_1", attributes: { reference_number: "p1", payments: [{ id: "pay_1", attributes: { amount: 15000 } }] } } },
});
const signed = (body: string, t = "1700000000") => `t=${t},te=${computeSignature(SECRET, t, body)},li=`;
const call = (body: string | undefined, header: string | undefined, extra: Record<string, unknown> = {}) =>
  handler({ body, headers: header ? { "paymongo-signature": header } : {}, ...extra } as never) as Promise<{ statusCode: number; body: string }>;

beforeEach(() => {
  getSecret.mockReset().mockResolvedValue(SECRET);
  processPaidEvent.mockReset();
  processRefundEvent.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  delete process.env.PAYMONGO_MODE;
});

describe("paymongo webhook handler", () => {
  it("refuses a call without a signature, with a wrong one, or with a signature over another body", async () => {
    expect((await call(PAID, undefined)).statusCode).toBe(400);
    expect((await call(PAID, "t=1,te=00,li=")).statusCode).toBe(400);
    expect((await call(PAID, signed(PAID + " "))).statusCode).toBe(400);
    expect((await call(undefined, undefined)).statusCode).toBe(400);
    expect(processPaidEvent).not.toHaveBeenCalled();
  });

  it("answers 500 (so PayMongo retries) when the secret cannot be read, and never processes anything", async () => {
    getSecret.mockRejectedValueOnce(new Error("no secret"));
    expect((await call(PAID, signed(PAID))).statusCode).toBe(500);
    expect(processPaidEvent).not.toHaveBeenCalled();
    // The webhook alarm (infra/envs/dev/alarms.tf) counts ERROR-level lines: every 500 must log with console.error.
    expect(console.error).toHaveBeenCalled();
  });

  it("a signed body that is not JSON is a 400", async () => {
    const junk = "not json";
    expect((await call(junk, signed(junk))).statusCode).toBe(400);
  });

  it("acknowledges a signed event it does not handle", async () => {
    const other = JSON.stringify({ data: { type: "payment.failed", data: {} } });
    const res = await call(other, signed(other));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ received: true, handled: false });
    expect(processPaidEvent).not.toHaveBeenCalled();
  });

  it("logs the outline (no values) of a signed event it does not understand", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const odd = JSON.stringify({ data: { type: "event", attributes: { type: "payment.paid", billing: { email: "secret@example.com" } } } });
    expect((await call(odd, signed(odd))).statusCode).toBe(200);
    const line = log.mock.calls.map((c) => c.join(" ")).find((l) => l.startsWith("webhook ignored"));
    expect(line).toContain("event | payment.paid");
    expect(line).toContain("billing:{email:string}");
    expect(line).not.toContain("secret@example.com");
  });

  it("a paid event with no payment id is processed all the same (the refund worker looks the id up later)", async () => {
    processPaidEvent.mockResolvedValueOnce({ outcome: "confirmed" });
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const noPay = JSON.stringify({ data: { type: "event", attributes: { type: "checkout_session.payment.paid", data: { id: "cs_1", attributes: { reference_number: "p1", payments: [] } } } } });
    expect((await call(noPay, signed(noPay))).statusCode).toBe(200);
    expect(processPaidEvent).toHaveBeenCalledWith({ paymentRef: "p1", checkoutSessionId: "cs_1", paymongoPaymentId: null, amountCents: null }, expect.any(String));
    expect(log.mock.calls.map((c) => c.join(" ")).some((l) => l.includes("pay-id-absent"))).toBe(true);
  });

  it("a signed refund update from PayMongo is recorded (whatever the event is called)", async () => {
    processRefundEvent.mockResolvedValueOnce("recorded");
    const body = JSON.stringify({ data: { type: "event", attributes: { type: "payment.refund.updated", data: { id: "ref_1", type: "refund", attributes: { payment_id: "pay_1", status: "succeeded" } } } } });
    const res = await call(body, signed(body));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ received: true, handled: true, outcome: "recorded" });
    expect(processRefundEvent).toHaveBeenCalledWith({ paymongoPaymentId: "pay_1", refundId: "ref_1", status: "succeeded" }, expect.any(String));
    expect(processPaidEvent).not.toHaveBeenCalled();
  });

  it("a failure while recording a refund update is a 500 so PayMongo retries", async () => {
    processRefundEvent.mockRejectedValueOnce(new Error("throttled"));
    const body = JSON.stringify({ data: { type: "event", attributes: { type: "x", data: { id: "ref_1", type: "refund", attributes: { payment_id: "pay_1", status: "failed" } } } } });
    expect((await call(body, signed(body))).statusCode).toBe(500);
    expect(console.error).toHaveBeenCalled(); // counted by the webhook alarm
  });

  it("processes a signed paid event and reports the outcome", async () => {
    processPaidEvent.mockResolvedValueOnce({ outcome: "confirmed" });
    const res = await call(PAID, signed(PAID));
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ received: true, handled: true, outcome: "confirmed" });
    expect(processPaidEvent).toHaveBeenCalledWith({ paymentRef: "p1", checkoutSessionId: "cs_1", paymongoPaymentId: "pay_1", amountCents: 15000 }, expect.any(String));
  });

  it("reports the reason when the payment needs a refund", async () => {
    processPaidEvent.mockResolvedValueOnce({ outcome: "needs_refund", reason: "no_hold" });
    expect(JSON.parse((await call(PAID, signed(PAID))).body)).toMatchObject({ outcome: "needs_refund", reason: "no_hold" });
  });

  it("a processing failure is a 500 so PayMongo retries", async () => {
    processPaidEvent.mockRejectedValueOnce(new Error("throttled"));
    expect((await call(PAID, signed(PAID))).statusCode).toBe(500);
    expect(console.error).toHaveBeenCalled(); // counted by the webhook alarm
  });

  it("verifies the signature on the DECODED body when API Gateway base64-encodes it", async () => {
    processPaidEvent.mockResolvedValueOnce({ outcome: "confirmed" });
    const res = await call(Buffer.from(PAID).toString("base64"), signed(PAID), { isBase64Encoded: true });
    expect(res.statusCode).toBe(200);
  });

  it("live mode checks the li signature, test mode the te signature", async () => {
    process.env.PAYMONGO_MODE = "live";
    expect((await call(PAID, signed(PAID))).statusCode).toBe(400); // te given, li expected
    processPaidEvent.mockResolvedValueOnce({ outcome: "confirmed" });
    const liHeader = `t=1700000000,te=,li=${computeSignature(SECRET, "1700000000", PAID)}`;
    expect((await call(PAID, liHeader)).statusCode).toBe(200);
  });
});

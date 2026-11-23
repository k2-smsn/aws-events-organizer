import { describe, expect, it } from "vitest";
import { PAYMENT_METHODS } from "../src/lib/payment-rules";
import { checkoutBody, createCheckoutSession, createRefund, errorSummary, fetchSessionPaymentId, isAlreadyRefunded, PayMongoError, refundBody } from "../src/lib/paymongo-api";

describe("checkout request", () => {
  const input = {
    eventTitle: "Tech Fair", tierName: "General", amountCents: 15000, paymentId: "pay-1", eventId: "e1", userId: "u1", tierId: "t1",
    successUrl: "https://x/ok", cancelUrl: "https://x/no",
  };

  it("builds the v2 body from the hold's amount and our reference", () => {
    const a = checkoutBody(input).data.attributes;
    expect(a.line_items).toEqual([{ name: "Tech Fair - General", amount: 15000, currency: "PHP", quantity: 1 }]);
    expect(a.reference_number).toBe("pay-1");
    expect(a.payment_method_types).toEqual([...PAYMENT_METHODS]);
    expect(a.success_url).toBe("https://x/ok");
    expect(a.metadata).toEqual({ paymentId: "pay-1", eventId: "e1", userId: "u1", tierId: "t1" });
  });
  it("offers no method whose payments cannot be refunded", () => {
    expect(PAYMENT_METHODS).not.toContain("qrph");
    expect(PAYMENT_METHODS).not.toContain("dob");
  });
  it("shortens a very long line item name", () => {
    expect(checkoutBody({ ...input, eventTitle: "x".repeat(300) }).data.attributes.line_items[0]!.name.length).toBe(100);
  });

  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  it("returns the session id and the checkout address", async () => {
    const ok = reply(200, { data: { id: "cs_1", attributes: { checkout_url: "https://checkout.paymongo.com/abc" } } });
    expect(await createCheckoutSession("sk_test_x", input, ok)).toEqual({ sessionId: "cs_1", checkoutUrl: "https://checkout.paymongo.com/abc" });
  });
  it("sends Basic auth with the secret key as user name and posts to /v2/checkout_sessions", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const spy = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ data: { id: "cs", attributes: { checkout_url: "u" } } }));
    }) as unknown as typeof fetch;
    await createCheckoutSession("sk_test_x", input, spy);
    expect(seen!.url).toBe("https://api.paymongo.com/v2/checkout_sessions");
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("sk_test_x:").toString("base64")}`);
  });
  it("turns PayMongo errors into a short message without the request", async () => {
    const bad = reply(400, { errors: [{ code: "parameter_invalid", detail: "amount is too low" }] });
    await expect(createCheckoutSession("sk_test_x", input, bad)).rejects.toThrow("parameter_invalid: amount is too low");
    await expect(createCheckoutSession("sk_test_x", input, bad)).rejects.toBeInstanceOf(PayMongoError);
    await expect(createCheckoutSession("sk_test_x", input, reply(200, { data: {} }))).rejects.toThrow("without a checkout address");
    expect(errorSummary(null)).toBe("no details");
  });
});

describe("refund request", () => {
  const input = { paymongoPaymentId: "pay_1", amountCents: 15000, note: "ticket refund (student_cancel)" };
  const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

  it("is always for the whole amount of the payment, with the 'others' reason that every version of the docs accepts", () => {
    expect(refundBody(input)).toEqual({ data: { attributes: { amount: 15000, payment_id: "pay_1", reason: "others", notes: "ticket refund (student_cancel)" } } });
  });
  it("posts to /v1/refunds with Basic auth and returns the refund id and status", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const spy = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return new Response(JSON.stringify({ data: { id: "ref_1", attributes: { status: "pending" } } }));
    }) as unknown as typeof fetch;
    expect(await createRefund("sk_test_x", input, spy)).toEqual({ refundId: "ref_1", status: "pending" });
    expect(seen!.url).toBe("https://api.paymongo.com/v1/refunds");
    expect((seen!.init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("sk_test_x:").toString("base64")}`);
  });
  it("keeps PayMongo's error code, and recognises 'already refunded' by it", async () => {
    const bad = reply(400, { errors: [{ code: "refund_amount_exceeds_payment", detail: "too much" }] });
    const err = await createRefund("sk", input, bad).catch((e) => e);
    expect(err).toBeInstanceOf(PayMongoError);
    expect(err.code).toBe("refund_amount_exceeds_payment");
    expect(isAlreadyRefunded(err)).toBe(true);
    expect(isAlreadyRefunded(new PayMongoError("x", "payment_not_found"))).toBe(false);
    expect(isAlreadyRefunded(new Error("refund_amount_exceeds_payment"))).toBe(false);
  });
  it("an answer without an id or status is an error", async () => {
    await expect(createRefund("sk", input, reply(200, { data: { id: "ref_1" } }))).rejects.toThrow("without an id or status");
  });
});

describe("looking a payment id up from the checkout session", () => {
  const answers = (...replies: { status: number; body: unknown }[]) => {
    const urls: string[] = [];
    const fetchImpl = (async (url: string) => {
      urls.push(url);
      const r = replies.shift() ?? { status: 500, body: null };
      return new Response(JSON.stringify(r.body), { status: r.status });
    }) as unknown as typeof fetch;
    return { fetchImpl, urls };
  };

  it("reads the pay_ id from the session", async () => {
    const { fetchImpl, urls } = answers({ status: 200, body: { data: { attributes: { payments: [{ id: "pay_1" }] } } } });
    expect(await fetchSessionPaymentId("sk", "cs_1", fetchImpl)).toBe("pay_1");
    expect(urls).toEqual(["https://api.paymongo.com/v2/checkout_sessions/cs_1"]);
  });
  it("tries the other API version when the first refuses", async () => {
    const { fetchImpl, urls } = answers({ status: 404, body: { errors: [{ code: "resource_not_found" }] } }, { status: 200, body: { data: { attributes: { payments: [{ id: "pay_2" }] } } } });
    expect(await fetchSessionPaymentId("sk", "cs_1", fetchImpl)).toBe("pay_2");
    expect(urls[1]).toBe("https://api.paymongo.com/v1/checkout_sessions/cs_1");
  });
  it("a session without a payment gives null; both versions refusing throws", async () => {
    expect(await fetchSessionPaymentId("sk", "cs_1", answers({ status: 200, body: { data: {} } }, { status: 200, body: { data: {} } }).fetchImpl)).toBeNull();
    await expect(fetchSessionPaymentId("sk", "cs_1", answers({ status: 404, body: null }, { status: 404, body: null }).fetchImpl)).rejects.toBeInstanceOf(PayMongoError);
  });
  it("sends the session id safely encoded", async () => {
    const { fetchImpl, urls } = answers({ status: 200, body: { id: "pay_3" } });
    await fetchSessionPaymentId("sk", "cs/../x", fetchImpl);
    expect(urls[0]).toContain("cs%2F..%2Fx");
  });
});

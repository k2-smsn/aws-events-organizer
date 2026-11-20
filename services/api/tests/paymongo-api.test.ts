import { describe, expect, it } from "vitest";
import { PAYMENT_METHODS } from "../src/lib/payment-rules";
import { checkoutBody, createCheckoutSession, errorSummary, PayMongoError } from "../src/lib/paymongo-api";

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

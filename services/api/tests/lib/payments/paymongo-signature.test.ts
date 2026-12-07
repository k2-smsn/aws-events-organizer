import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { computeSignature, parseSignatureHeader, verifyWebhookSignature } from "../../../src/lib/payments/paymongo-signature";

describe("webhook signature", () => {
  const secret = "whsk_test_secret";
  const body = '{"data":{"type":"x"}}';
  const t = "1700000000";
  const sig = createHmac("sha256", secret).update(`${t}.${body}`).digest("hex");

  it("parses the three parts of the header", () => {
    expect(parseSignatureHeader("t=1,te=abc,li=")).toEqual({ t: "1", te: "abc", li: "" });
    expect(parseSignatureHeader("t=1,li=zzz")).toEqual({ t: "1", te: "", li: "zzz" });
    expect(parseSignatureHeader(undefined)).toBeNull();
    expect(parseSignatureHeader("te=abc")).toBeNull();
    expect(parseSignatureHeader("garbage")).toBeNull();
  });

  it("computeSignature is HMAC-SHA256 of 'timestamp.body'", () => {
    expect(computeSignature(secret, t, body)).toBe(sig);
  });

  it("accepts the right test-mode signature", () => {
    expect(verifyWebhookSignature({ header: `t=${t},te=${sig},li=`, rawBody: body, secret, mode: "test" })).toBe(true);
    expect(verifyWebhookSignature({ header: `t=${t},te=${sig.toUpperCase()},li=`, rawBody: body, secret, mode: "test" })).toBe(true);
  });

  it("uses te in test mode and li in live mode", () => {
    expect(verifyWebhookSignature({ header: `t=${t},te=${sig},li=`, rawBody: body, secret, mode: "live" })).toBe(false);
    expect(verifyWebhookSignature({ header: `t=${t},te=,li=${sig}`, rawBody: body, secret, mode: "live" })).toBe(true);
    expect(verifyWebhookSignature({ header: `t=${t},te=,li=${sig}`, rawBody: body, secret, mode: "test" })).toBe(false);
  });

  it("rejects a changed body, a wrong secret, a changed timestamp, a short value and a missing header", () => {
    const header = `t=${t},te=${sig},li=`;
    expect(verifyWebhookSignature({ header, rawBody: body + " ", secret, mode: "test" })).toBe(false);
    expect(verifyWebhookSignature({ header, rawBody: body, secret: "other", mode: "test" })).toBe(false);
    expect(verifyWebhookSignature({ header: `t=1700000001,te=${sig},li=`, rawBody: body, secret, mode: "test" })).toBe(false);
    expect(verifyWebhookSignature({ header: `t=${t},te=abc,li=`, rawBody: body, secret, mode: "test" })).toBe(false);
    expect(verifyWebhookSignature({ header: undefined, rawBody: body, secret, mode: "test" })).toBe(false);
    expect(verifyWebhookSignature({ header, rawBody: body, secret: "", mode: "test" })).toBe(false);
  });
});

import { PAYMENT_METHODS } from "./payment-rules";
import { findPaymentId } from "./paymongo-events";

// The one place that talks to PayMongo's REST API (Hosted Checkout, v2: the Payment Intent is created only when the
// student actually pays). Authentication is HTTP Basic with the SECRET key as the user name and an empty password.
const API = "https://api.paymongo.com";
const TIMEOUT_MS = 8000;

// itemName is what the student sees on PayMongo's page; metadata (string values) comes back in the webhook.
export type CheckoutInput = {
  itemName: string;
  amountCents: number;
  paymentId: string;
  metadata: Record<string, string>;
  successUrl: string;
  cancelUrl: string;
};

const readJson = (res: Response): Promise<unknown> => res.json().catch(() => null);

const clip = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}\u2026` : value);

// The request body. amount is in centavos; reference_number comes back in the webhook; metadata values are strings.
export const checkoutBody = (p: CheckoutInput) => ({
  data: {
    attributes: {
      line_items: [{ name: clip(p.itemName, 100), amount: p.amountCents, currency: "PHP", quantity: 1 }],
      payment_method_types: [...PAYMENT_METHODS],
      success_url: p.successUrl,
      cancel_url: p.cancelUrl,
      reference_number: p.paymentId,
      metadata: { paymentId: p.paymentId, ...p.metadata },
    },
  },
});

export class PayMongoError extends Error {
  // code = the first error code PayMongo gave (for example "refund_amount_exceeds_payment"), when it gave one.
  constructor(
    message: string,
    public code?: string
  ) {
    super(message);
    this.name = "PayMongoError";
  }
}

const basicAuth = (secretKey: string): string => `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`;

// Every call: Basic auth with the secret key, JSON in, JSON out, and a time limit (a hung call must not hold the Lambda).
const request = (secretKey: string, fetchImpl: typeof fetch, path: string, body?: unknown): Promise<Response> =>
  fetchImpl(`${API}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { Authorization: basicAuth(secretKey), Accept: "application/json", ...(body !== undefined && { "Content-Type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

const firstCode = (payload: unknown): string | undefined => (payload as { errors?: { code?: string }[] } | null)?.errors?.[0]?.code;

// Short text of a PayMongo error answer ({ errors: [{ code, detail }] }). Never includes the request or any key.
export const errorSummary = (payload: unknown): string => {
  const errors = (payload as { errors?: { code?: string; detail?: string }[] } | null)?.errors;
  if (!Array.isArray(errors) || errors.length === 0) return "no details";
  return errors.map((e) => [e.code, e.detail].filter(Boolean).join(": ")).join("; ");
};

export const createCheckoutSession = async (
  secretKey: string,
  input: CheckoutInput,
  fetchImpl: typeof fetch = fetch
): Promise<{ sessionId: string; checkoutUrl: string }> => {
  const res = await request(secretKey, fetchImpl, "/v2/checkout_sessions", checkoutBody(input));
  const payload = await readJson(res);
  if (!res.ok) throw new PayMongoError(`PayMongo refused the checkout (${res.status}): ${errorSummary(payload)}`, firstCode(payload));
  const data = (payload as { data?: { id?: unknown; attributes?: { checkout_url?: unknown } } } | null)?.data;
  const sessionId = data?.id;
  const checkoutUrl = data?.attributes?.checkout_url;
  if (typeof sessionId !== "string" || typeof checkoutUrl !== "string") throw new PayMongoError("PayMongo answered without a checkout address");
  return { sessionId, checkoutUrl };
};

// ---- Refunds ----

// A refund is ALWAYS for the full amount of the payment. That is what makes retries safe: PayMongo has no idempotency key
// for refunds, but a second full refund of the same payment is refused (the amount is more than what is left), and the
// worker reads that refusal as "already refunded".
export const refundBody = (p: { paymongoPaymentId: string; amountCents: number; note: string }) => ({
  data: { attributes: { amount: p.amountCents, payment_id: p.paymongoPaymentId, reason: "others", notes: p.note } },
});

// PayMongo's refusal of a refund that would exceed what is left of the payment.
export const isAlreadyRefunded = (err: unknown): boolean => err instanceof PayMongoError && err.code === "refund_amount_exceeds_payment";

// status is pending, processing, succeeded or failed (the first three mean PayMongo accepted the refund).
export const createRefund = async (
  secretKey: string,
  input: { paymongoPaymentId: string; amountCents: number; note: string },
  fetchImpl: typeof fetch = fetch
): Promise<{ refundId: string; status: string }> => {
  const res = await request(secretKey, fetchImpl, "/v1/refunds", refundBody(input));
  const payload = await readJson(res);
  if (!res.ok) throw new PayMongoError(`PayMongo refused the refund (${res.status}): ${errorSummary(payload)}`, firstCode(payload));
  const data = (payload as { data?: { id?: unknown; attributes?: { status?: unknown } } } | null)?.data;
  if (typeof data?.id !== "string" || typeof data.attributes?.status !== "string") throw new PayMongoError("PayMongo answered the refund without an id or status");
  return { refundId: data.id, status: data.attributes.status };
};

// The payment id (pay_xxx) of a paid checkout session, read from PayMongo itself. Used by the refund worker when the paid
// webhook did not carry it. Returns null when the session lists no payment. Both API versions' addresses are tried, because
// the docs do not say which one serves sessions made through the v2 checkout.
export const fetchSessionPaymentId = async (secretKey: string, sessionId: string, fetchImpl: typeof fetch = fetch): Promise<string | null> => {
  let lastError: PayMongoError | null = null;
  for (const path of [`/v2/checkout_sessions/${encodeURIComponent(sessionId)}`, `/v1/checkout_sessions/${encodeURIComponent(sessionId)}`]) {
    const res = await request(secretKey, fetchImpl, path);
    const payload = await readJson(res);
    if (res.ok) {
      const found = findPaymentId(payload);
      if (found) return found;
      continue; // a valid answer with no payment in it: the other version will say the same, but ask it too
    }
    lastError = new PayMongoError(`PayMongo refused the checkout session lookup (${res.status}): ${errorSummary(payload)}`, firstCode(payload));
  }
  if (lastError) throw lastError;
  return null;
};

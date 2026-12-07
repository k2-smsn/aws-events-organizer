import { PAYMENT_METHODS } from "./payment-rules";
import { describeShape, findPaymentId } from "./paymongo-events";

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
  // code is the first error code PayMongo gave, for example refund_amount_exceeds_payment, when it gave one.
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

// Short text of a PayMongo error answer, which holds a list of errors with a code and a detail. Never includes the request or any key.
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

// REFUNDS

// A refund is ALWAYS for the full amount of the payment. PayMongo documents no idempotency key for refunds, so the worker
// makes retries safe. Before creating a refund it asks PayMongo for the payment's refunds with listRefunds and records one
// that already exists instead of making a second. PayMongo also refuses a second full refund. That refusal only makes the
// worker ask again, see isRefundRefused, and is never taken as proof on its own.
export const refundBody = (p: { paymongoPaymentId: string; amountCents: number; note: string }) => ({
  data: { attributes: { amount: p.amountCents, payment_id: p.paymongoPaymentId, reason: "others", notes: p.note } },
});

// PayMongo's refusals of a refund because one exists already: more than what is left of the payment (the docs name both
// codes), or an earlier refund still pending or processing.
const REFUND_EXISTS_CODES = new Set(["refund_amount_exceeds_payment", "parameter_above_maximum", "resource_pending_state", "resource_processing_state"]);
export const isRefundRefused = (err: unknown): boolean => err instanceof PayMongoError && err.code !== undefined && REFUND_EXISTS_CODES.has(err.code);

// PayMongo does not know the payment (the docs name both codes): no retry can fix that.
export const isUnknownPayment = (err: unknown): boolean => err instanceof PayMongoError && (err.code === "resource_not_found" || err.code === "payment_not_found");

// A refund PayMongo already has for a payment, as the list gives it.
export type ExistingRefund = { refundId: string; status: string };

// The refunds PayMongo has for one payment, from GET /v1/refunds with a payment_id parameter. The default page of 10 is
// plenty for full refunds. The docs name the filter data.attributes.payment_id, but the real API refuses that with the
// message that a data attribute is not allowed as a filter, and accepts plain payment_id. Only items for THIS payment with
// an id and a status are kept, so a filter PayMongo ignored could never make another payment's refund count. The outline
// of the answer, key names and types only, is logged.
export const listRefunds = async (secretKey: string, paymongoPaymentId: string, fetchImpl: typeof fetch = fetch): Promise<ExistingRefund[]> => {
  const res = await request(secretKey, fetchImpl, `/v1/refunds?payment_id=${encodeURIComponent(paymongoPaymentId)}`);
  const payload = await readJson(res);
  if (!res.ok) throw new PayMongoError(`PayMongo refused the refund list (${res.status}): ${errorSummary(payload)}`, firstCode(payload));
  console.log("refund list outline", describeShape(payload));
  const data = (payload as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) throw new PayMongoError("PayMongo answered the refund list without a list");
  return data.flatMap((item: { id?: unknown; attributes?: { status?: unknown; payment_id?: unknown } } | null) =>
    typeof item?.id === "string" && typeof item.attributes?.status === "string" && item.attributes.payment_id === paymongoPaymentId
      ? [{ refundId: item.id, status: item.attributes.status }]
      : []
  );
};

// A refund PayMongo accepted (pending, processing or succeeded): anything but failed.
export const acceptedRefund = (refunds: ExistingRefund[]): ExistingRefund | undefined => refunds.find((r) => r.status !== "failed");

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

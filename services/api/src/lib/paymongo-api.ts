import { PAYMENT_METHODS } from "./payment-rules";

// The one place that talks to PayMongo's REST API (Hosted Checkout, v2: the Payment Intent is created only when the
// student actually pays). Authentication is HTTP Basic with the SECRET key as the user name and an empty password.
const API = "https://api.paymongo.com";

export type CheckoutInput = {
  eventTitle: string;
  tierName: string;
  amountCents: number;
  paymentId: string;
  eventId: string;
  userId: string;
  tierId: string;
  successUrl: string;
  cancelUrl: string;
};

const clip = (value: string, max: number): string => (value.length > max ? `${value.slice(0, max - 1)}\u2026` : value);

// The request body. amount is in centavos; reference_number comes back in the webhook; metadata values are strings.
export const checkoutBody = (p: CheckoutInput) => ({
  data: {
    attributes: {
      line_items: [{ name: clip(`${p.eventTitle} - ${p.tierName}`, 100), amount: p.amountCents, currency: "PHP", quantity: 1 }],
      payment_method_types: [...PAYMENT_METHODS],
      success_url: p.successUrl,
      cancel_url: p.cancelUrl,
      reference_number: p.paymentId,
      metadata: { paymentId: p.paymentId, eventId: p.eventId, userId: p.userId, tierId: p.tierId },
    },
  },
});

export class PayMongoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PayMongoError";
  }
}

const basicAuth = (secretKey: string): string => `Basic ${Buffer.from(`${secretKey}:`).toString("base64")}`;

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
  const res = await fetchImpl(`${API}/v2/checkout_sessions`, {
    method: "POST",
    headers: { Authorization: basicAuth(secretKey), "Content-Type": "application/json", Accept: "application/json" },
    body: JSON.stringify(checkoutBody(input)),
    signal: AbortSignal.timeout(8000),
  });
  const payload: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new PayMongoError(`PayMongo refused the checkout (${res.status}): ${errorSummary(payload)}`);
  const data = (payload as { data?: { id?: unknown; attributes?: { checkout_url?: unknown } } } | null)?.data;
  const sessionId = data?.id;
  const checkoutUrl = data?.attributes?.checkout_url;
  if (typeof sessionId !== "string" || typeof checkoutUrl !== "string") throw new PayMongoError("PayMongo answered without a checkout address");
  return { sessionId, checkoutUrl };
};

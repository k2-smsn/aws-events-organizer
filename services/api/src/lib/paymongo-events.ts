// Reads PayMongo's "checkout_session.payment.paid" webhook (pure, no AWS SDK). The body is written defensively because
// the exact shape can differ between API versions: the event type and the checkout session are looked for in both
// places they are documented ({ data: { type, data: session } } and the older { data: { attributes: { type, data } } }).
export type PaidEvent = {
  paymentRef: string; // the reference_number we sent = our paymentId
  checkoutSessionId: string | null;
  paymongoPaymentId: string | null; // pay_xxx, needed later to refund
  amountCents: number | null; // what PayMongo says it took (null = not in the event)
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

const PAID_EVENT_TYPE = "checkout_session.payment.paid";

export const parsePaidEvent = (body: unknown): PaidEvent | null => {
  if (!isObject(body) || !isObject(body.data)) return null;
  const ev = body.data;
  const attrs = isObject(ev.attributes) ? ev.attributes : {};
  // The event name is data.type in one layout, but in PayMongo's classic layout data.type is just the word "event" and the
  // name is data.attributes.type. So accept the name in EITHER place (never stop at the first non-empty one).
  if (text(ev.type) !== PAID_EVENT_TYPE && text(attrs.type) !== PAID_EVENT_TYPE) return null;

  const session = isObject(ev.data) ? ev.data : isObject(attrs.data) ? attrs.data : null;
  if (!session) return null;
  const sa = isObject(session.attributes) ? session.attributes : {};
  const paymentRef = text(sa.reference_number);
  if (!paymentRef) return null;

  const first = Array.isArray(sa.payments) && isObject(sa.payments[0]) ? sa.payments[0] : null;
  const firstAttrs = first && isObject(first.attributes) ? first.attributes : {};
  return {
    paymentRef,
    checkoutSessionId: text(session.id),
    paymongoPaymentId: first ? text(first.id) : null,
    amountCents: typeof firstAttrs.amount === "number" && Number.isInteger(firstAttrs.amount) ? firstAttrs.amount : null,
  };
};

// A privacy-safe outline of a body we did not understand, for the log: only key names and value TYPES, never values
// (no names, e-mails or card data). Example: {data:{type:string,attributes:{type:string,data:{id:string}}}}
export const describeShape = (value: unknown, depth = 0): string => {
  if (Array.isArray(value)) return value.length === 0 ? "[]" : `[${depth >= 7 ? "..." : describeShape(value[0], depth + 1)}]`;
  if (isObject(value)) {
    if (depth >= 7) return "{...}";
    return `{${Object.keys(value).slice(0, 25).map((k) => `${k}:${describeShape(value[k], depth + 1)}`).join(",")}}`;
  }
  return value === null ? "null" : typeof value;
};

// The event name(s) a body carries, for the log (these are PayMongo's own event names, not personal data).
export const peekEventNames = (body: unknown): string => {
  if (!isObject(body) || !isObject(body.data)) return "none";
  const attrs = isObject(body.data.attributes) ? body.data.attributes : {};
  return [text(body.data.type), text(attrs.type)].filter(Boolean).join(" | ") || "none";
};

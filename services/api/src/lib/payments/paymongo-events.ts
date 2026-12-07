// Reads PayMongo's checkout_session.payment.paid webhook. Pure, with no AWS SDK. The body is read defensively, because the
// exact shape can differ between API versions. The event type and the checkout session are looked for in both places they
// are documented: data with type and the session in data, and the older data with attributes holding type and data.
export type PaidEvent = {
  paymentRef: string; // the reference_number sent to PayMongo, which is the paymentId
  checkoutSessionId: string | null;
  // pay_xxx, needed to refund. The real paid event does NOT carry it: the checkout session inside it is a snapshot taken before
  // the payment was recorded on it (payments is empty, paid_at is null). It is read here only if PayMongo ever fills it in;
  // otherwise the refund worker asks PayMongo for it when a refund is due.
  paymongoPaymentId: string | null;
  amountCents: number | null; // what PayMongo says it took, null when the event does not say
};

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);

const PAID_EVENT_TYPE = "checkout_session.payment.paid";

// The two things every event body carries, whichever layout it has: its name(s) and the resource inside it (the checkout
// session, or the refund). The name is data.type in one layout, but in PayMongo's classic layout data.type is just the word
// "event" and the name is data.attributes.type, so BOTH places are read. The resource is data.data or data.attributes.data.
const eventParts = (body: unknown): { names: string[]; resource: Record<string, unknown> | null } | null => {
  if (!isObject(body) || !isObject(body.data)) return null;
  const ev = body.data;
  const attrs = isObject(ev.attributes) ? ev.attributes : {};
  const resource = isObject(ev.data) ? ev.data : isObject(attrs.data) ? attrs.data : null;
  return { names: [text(ev.type), text(attrs.type)].filter((n): n is string => n !== null), resource };
};

// The first PayMongo payment id (pay_xxx) found anywhere inside a value, or null. Used to read a checkout session that PayMongo
// returned when asked (refund-run.ts), whose exact shape is not documented: only a string that starts with "pay_" counts, so
// nothing else can be mistaken for it. Depth-limited, so a strange body cannot make it loop.
export const findPaymentId = (value: unknown, depth = 0): string | null => {
  if (typeof value === "string") return /^pay_[A-Za-z0-9]+$/.test(value) ? value : null;
  if (depth >= 8 || value === null || typeof value !== "object") return null;
  for (const child of Array.isArray(value) ? value : Object.values(value)) {
    const found = findPaymentId(child, depth + 1);
    if (found) return found;
  }
  return null;
};

export const parsePaidEvent = (body: unknown): PaidEvent | null => {
  const parts = eventParts(body);
  if (!parts || !parts.names.includes(PAID_EVENT_TYPE) || !parts.resource) return null;
  const session = parts.resource;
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

// A refund update from PayMongo. The event NAME is not checked, because the docs disagree on it, such as
// payment.refund.updated or refund.succeeded. Any event whose resource is a refund counts. It names the payment by
// PayMongo's pay_ id.
export type RefundEvent = { paymongoPaymentId: string; refundId: string | null; status: string };

export const parseRefundEvent = (body: unknown): RefundEvent | null => {
  const resource = eventParts(body)?.resource;
  if (!resource || text(resource.type) !== "refund") return null;
  const attrs = isObject(resource.attributes) ? resource.attributes : {};
  const paymongoPaymentId = text(attrs.payment_id);
  const status = text(attrs.status);
  return paymongoPaymentId && status ? { paymongoPaymentId, refundId: text(resource.id), status } : null;
};

// A privacy safe outline of a body that was not understood, for the log: only key names and value TYPES, never values, so
// no names, emails or card data. Example: data, type string, attributes with type string and data with id string.
export const describeShape = (value: unknown, depth = 0): string => {
  if (Array.isArray(value)) return value.length === 0 ? "[]" : `[${depth >= 7 ? "..." : describeShape(value[0], depth + 1)}]`;
  if (isObject(value)) {
    if (depth >= 7) return "{...}";
    return `{${Object.keys(value).slice(0, 25).map((k) => `${k}:${describeShape(value[k], depth + 1)}`).join(",")}}`;
  }
  return value === null ? "null" : typeof value;
};

// The event name(s) a body carries, for the log (these are PayMongo's own event names, not personal data).
export const peekEventNames = (body: unknown): string => eventParts(body)?.names.join(" | ") || "none";

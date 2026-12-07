// Pure rules for paying for a held ticket (no AWS SDK, no Zod).
import type { PaidEvent } from "./paymongo-events";

// PayMongo's official floor is PHP 1.00, but some methods need more and several sources say PHP 20.00. A paid price
// must be at least this many centavos (checked when an event or tier is saved).
export const MIN_PAID_PRICE_CENTS = 2000;

// Payment methods offered on the PayMongo page. Only methods whose payments can be refunded through the API. QR Ph and online
// banking are left out on purpose, because the refund cannot return their money automatically.
export const PAYMENT_METHODS = ["card", "gcash", "paymaya", "grab_pay"] as const;

// The browser origin the student is sent back to. Only these are accepted (a client-supplied address is never trusted).
const LOCAL_WEB_ORIGIN = "http://localhost:5173";
export const returnOrigin = (requestOrigin: string | undefined, webUrl: string): string => {
  const allowed = [webUrl, LOCAL_WEB_ORIGIN];
  return requestOrigin !== undefined && allowed.includes(requestOrigin) ? requestOrigin : webUrl;
};

// Where PayMongo sends the student after paying or after backing out. The page at `path` reads ?checkout= and reacts
// (the event page for a ticket, the organizations page for a membership fee).
export const returnUrls = (origin: string, path: string): { successUrl: string; cancelUrl: string } => {
  const base = `${origin}${path}`;
  return { successUrl: `${base}?checkout=success`, cancelUrl: `${base}?checkout=cancelled` };
};

type Item = Record<string, unknown>;

// What POST /events/{eventId}/tickets/checkout should do, decided from the ticket, the event and the ticket's payment.
// create: the first click for this hold. Write the payment, then ask PayMongo for a checkout page.
// resume: the payment exists but PayMongo was never asked, or the answer was lost. Ask again with the same reference.
// reuse: the checkout page already exists. Send the student back to it, so a double click never makes a second page.
// refuse: nothing to pay. status and error are the HTTP answer.
export type CheckoutPlan =
  | { action: "create" }
  | { action: "resume"; paymentId: string }
  | { action: "reuse"; paymentId: string; checkoutUrl: string }
  | { action: "refuse"; status: 404 | 409; error: string };

export const planCheckout = (ticket: Item | undefined, event: Item | undefined, payment: Item | undefined, now: string): CheckoutPlan => {
  const refuse = (status: 404 | 409, error: string): CheckoutPlan => ({ action: "refuse", status, error });
  if (!ticket) return refuse(404, "You have no ticket to pay for on this event");
  if (ticket.status === "confirmed") return refuse(409, "You already have a confirmed ticket for this event");
  if (ticket.status !== "held") return refuse(409, "This ticket cannot be paid for");
  if ((ticket.holdExpiresAt as string) <= now) return refuse(409, "Your hold has expired. Reserve a ticket again");
  if (!event || event.status !== "published") return refuse(409, "This event is no longer on sale");
  if ((event.startsAt as string) <= now) return refuse(409, "This event has already started");
  const amount = ticket.pricePaidCents as number;
  if (!(amount > 0)) return refuse(409, "This ticket is free, there is nothing to pay");
  if (amount < MIN_PAID_PRICE_CENTS) return refuse(409, "This ticket's price is below the minimum for online payment");

  const paymentId = ticket.paymentId as string | undefined;
  if (paymentId === undefined) return { action: "create" };
  if (!payment) return refuse(409, "The payment for this ticket could not be found. Please try again later");
  if (payment.status !== "pending") return refuse(409, "The payment for this ticket was already processed");
  const checkoutUrl = payment.checkoutUrl as string | undefined;
  return checkoutUrl ? { action: "reuse", paymentId, checkoutUrl } : { action: "resume", paymentId };
};

// Why a verified "paid" webhook could not turn its hold into a ticket. The payment is then flagged for a refund.
export type RefundReason = "no_hold" | "event_not_published" | "counters" | "amount_mismatch" | "no_membership";

// Why a payment that DID turn into a ticket or a membership is refunded, because a person or an event asked for it.
// membership_refund: the student took their fee back inside its window. member_removed: an officer removed them inside it.
export type RequestedRefundReason = "student_cancel" | "event_recalled" | "membership_refund" | "member_removed";

// orphan: money with nothing behind it, so there is nothing to give back but the money. sale: a confirmed ticket was sold,
// so the place goes back on sale when the refund is accepted. membership: a paid membership term, which ends when the
// refund is accepted. A payment flagged before refunds existed has no kind, so it is an orphan.
export type RefundKind = "orphan" | "sale" | "membership";

// What a payment paid for. A payment made before memberships existed has no purpose: it is a ticket.
export type PaymentPurpose = "ticket" | "membership";
export const purposeOf = (payment: Record<string, unknown>): PaymentPurpose => (payment.purpose === "membership" ? "membership" : "ticket");

// The amount PayMongo says it took must equal the amount asked for. null means the event did not say, so there is nothing to compare.
export const amountMatches = (paid: PaidEvent, payment: Item): boolean => paid.amountCents === null || paid.amountCents === payment.amountCents;

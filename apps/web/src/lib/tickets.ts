import type { EventDetail, EventStatus, MyTicket, Tier, TicketStatus } from "../api/types";
import { formatDateTime, formatPhp, formatPrice } from "./format";

// Statuses that BLOCK a new purchase (one ticket per student per event). A cancelled or refunded ticket does not.
const ACTIVE: TicketStatus[] = ["held", "confirmed", "refund_pending"];
export const isActiveTicket = (ticket: MyTicket | null): ticket is MyTicket => ticket !== null && ACTIVE.includes(ticket.status);

// A confirmed ticket of a published event shows a QR code, until it has been checked in at the door (the API checks it
// again and answers 409 otherwise).
export const hasQrCode = (ticketStatus: TicketStatus, eventStatus: EventStatus | null, checkedInAt?: string): boolean =>
  ticketStatus === "confirmed" && eventStatus === "published" && checkedInAt === undefined;

// What one tier row of the event page offers this viewer.
// buy: a button, whose label says what it does.
// yours: this is the tier the viewer already holds.
// none: no button, and the reason, if any, is shown instead.
// The server checks everything again when the button is pressed. This only decides what to show.
export type TierAction = { kind: "buy"; label: string } | { kind: "yours" } | { kind: "none"; reason: string | null };

export const tierAction = (event: EventDetail, tier: Tier, nowMs: number): TierAction => {
  if (event.status === "recalled") return { kind: "none", reason: null }; // the recall banner explains it
  if (event.status !== "published") return { kind: "none", reason: "Not on sale" };
  if (new Date(event.startsAt).getTime() <= nowMs) return { kind: "none", reason: "Ticket sales closed: the event has started" };
  if (isActiveTicket(event.myTicket)) {
    return event.myTicket.tierId === tier.tierId ? { kind: "yours" } : { kind: "none", reason: null };
  }
  if (tier.priceCents === null) return { kind: "none", reason: "Not available to you" };
  if (tier.soldOut) return { kind: "none", reason: "Sold out" };
  if (tier.available === 0) return { kind: "none", reason: "None free right now" };
  return { kind: "buy", label: tier.priceCents === 0 ? "Get ticket" : `Reserve for ${formatPrice(tier.priceCents)}` };
};

// COMING BACK FROM PAYMONGO
// PayMongo sends the student back to the event page with checkout set to success or cancelled. That is only a message for
// the student. The ticket is confirmed by the webhook, never by this address.
export type CheckoutReturn = "success" | "cancelled" | null;
export const checkoutReturn = (search: string): CheckoutReturn => {
  const value = new URLSearchParams(search).get("checkout");
  return value === "success" || value === "cancelled" ? value : null;
};

// After a success return the page asks again every PAYMENT_POLL_MS while the payment is still unconfirmed (a ticket still held, a
// fee still payable), for at most PAYMENT_POLL_LIMIT_MS.
export const PAYMENT_POLL_MS = 2000;
export const PAYMENT_POLL_LIMIT_MS = 90_000;

export const payLabel = (amountCents: number, busy: boolean): string => (busy ? "Opening payment..." : `Pay ${formatPrice(amountCents)}`);

// The message under the event title after the student comes back from PayMongo, or null when there is nothing to say.
export type CheckoutNotice = { tone: "success" | "warning"; text: string };
export const checkoutNotice = (returned: CheckoutReturn, ticket: MyTicket | null): CheckoutNotice | null => {
  if (returned === "success") {
    if (ticket?.status === "confirmed") return { tone: "success", text: "Payment received. Your ticket is confirmed." };
    if (ticket?.status === "held") return { tone: "warning", text: "Payment received. Confirming your ticket, this usually takes a few seconds..." };
    return {
      tone: "warning",
      text: "We could not match your payment to a ticket (your hold may have ended while you paid). Please do not pay again: your payment is recorded and will be reviewed for a refund.",
    };
  }
  if (returned === "cancelled" && ticket?.status === "held") return { tone: "warning", text: "Payment cancelled. Your ticket is still on hold until the timer runs out." };
  return null;
};

// Time left of a hold (never negative) and its m:ss text.
export const msLeft = (iso: string, nowMs: number): number => Math.max(0, new Date(iso).getTime() - nowMs);

export const formatCountdown = (ms: number): string => {
  const total = Math.ceil(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
};

export const ticketStatusLabel = (status: TicketStatus): string => {
  switch (status) {
    case "held":
      return "Awaiting payment";
    case "confirmed":
      return "Confirmed";
    case "cancelled":
      return "Cancelled";
    case "refund_pending":
      return "Refund pending";
    case "refunded":
      return "Refunded";
  }
};

export const ticketStatusTone = (status: TicketStatus): "success" | "warning" | "neutral" =>
  status === "confirmed" ? "success" : status === "held" || status === "refund_pending" ? "warning" : "neutral";

// What the cancel button is called and asks, by what the ticket is: an unpaid hold, a free ticket, or a paid ticket (a refund).
type CancelTicket = Pick<MyTicket, "status" | "pricePaidCents">;
const isPaidConfirmed = (ticket: CancelTicket): boolean => ticket.status === "confirmed" && ticket.pricePaidCents > 0;

export const cancelLabel = (ticket: CancelTicket): string => (ticket.status === "held" ? "Release hold" : isPaidConfirmed(ticket) ? "Cancel and refund" : "Cancel ticket");

// The box that asks before the cancel button acts: its title and text (the confirm button is cancelLabel). A paid ticket
// names its refund ("PHP 150.00") and is red: it cannot be undone and the money leaves the event.
export type CancelDialog = { title: string; body: string; danger: boolean };
export const cancelDialog = (ticket: CancelTicket): CancelDialog => {
  if (ticket.status === "held") return { title: "Release your hold?", body: "You have not paid yet, so nothing is charged. The ticket goes back on sale.", danger: false };
  if (isPaidConfirmed(ticket)) {
    return {
      title: "Cancel your ticket?",
      body: `You get ${formatPhp(ticket.pricePaidCents)} back. The refund goes to the payment method you used and can take a few days to arrive. The ticket goes back on sale.`,
      danger: true,
    };
  }
  return { title: "Cancel your ticket?", body: "Your ticket goes back on sale. You can get one again later if tickets remain.", danger: true };
};

// The line under a confirmed PAID ticket about refunds (null for anything else). The server decides canCancel; this only explains it.
export const refundNote = (ticket: Pick<MyTicket, "status" | "pricePaidCents" | "canCancel" | "refundableUntil">): string | null => {
  if (!isPaidConfirmed(ticket)) return null;
  if (ticket.canCancel && ticket.refundableUntil) return `You can cancel for a full refund until ${formatDateTime(ticket.refundableUntil)}.`;
  return ticket.refundableUntil === undefined ? "This ticket is not refundable." : "Refunds are closed for this ticket.";
};

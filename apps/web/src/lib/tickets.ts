import type { EventDetail, MyTicket, Tier, TicketStatus } from "../api/types";
import { formatPrice } from "./format";

// Statuses that BLOCK a new purchase (one ticket per student per event). A cancelled or refunded ticket does not.
const ACTIVE: TicketStatus[] = ["held", "confirmed", "refund_pending"];
export const isActiveTicket = (ticket: MyTicket | null): ticket is MyTicket => ticket !== null && ACTIVE.includes(ticket.status);

// What one tier row of the event page offers this viewer.
//   buy   = a button (label says what it does)
//   yours = this is the tier the viewer already holds
//   none  = no button; reason (if any) is shown instead
// The server re-checks everything when the button is pressed; this only decides what to show.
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

export const ticketStatusTone = (status: TicketStatus): "green" | "amber" | "slate" =>
  status === "confirmed" ? "green" : status === "held" || status === "refund_pending" ? "amber" : "slate";

export const cancelLabel = (status: TicketStatus): string => (status === "held" ? "Release hold" : "Cancel ticket");

export const cancelConfirmText = (status: TicketStatus): string =>
  status === "held" ? "Release this hold? The ticket goes back on sale." : "Cancel this ticket? You can buy again later if tickets remain.";

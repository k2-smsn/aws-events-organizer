import { planCancel } from "./ticket-cancel";
import { isVisibleTicket } from "./ticket-view";

type Item = Record<string, unknown>;

// The viewer's OWN ticket on one event, as GET /events/{eventId} shows it, or null when there is nothing to show.
// A hold whose time ran out is not a ticket any more, so it is hidden, the same rule as my tickets.
// A cancelled or refunded ticket IS returned, because it is still the viewer's record and buying again is allowed, so the
// page can say what happened and still offer to buy again.
// canCancel comes from planCancel, the one rule the cancel endpoint also uses.
export const toMyTicket = (ticket: Item | undefined, event: Item, now: string) => {
  if (!ticket || !isVisibleTicket(ticket, now)) return null;
  return {
    tierId: ticket.tierId as string,
    status: ticket.status as string,
    // For a held ticket this is the amount still to be paid.
    pricePaidCents: ticket.pricePaidCents as number,
    ...(ticket.status === "held" && { holdExpiresAt: ticket.holdExpiresAt as string }),
    ...(ticket.refundableUntil !== undefined && { refundableUntil: ticket.refundableUntil as string }),
    ...(ticket.cancelledAt !== undefined && { cancelledAt: ticket.cancelledAt as string }),
    ...(ticket.checkedInAt !== undefined && { checkedInAt: ticket.checkedInAt as string }),
    canCancel: planCancel(ticket, event, now).action !== "refuse",
  };
};

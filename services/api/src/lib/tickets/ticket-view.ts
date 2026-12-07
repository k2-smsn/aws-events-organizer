import { planCancel } from "./ticket-cancel";

type Item = Record<string, unknown>;

// An unpaid hold whose time ran out is not a ticket any more (and AWS may delete it at any moment): hide it.
export const isVisibleTicket = (ticket: Item, now: string): boolean => ticket.status !== "held" || (ticket.holdExpiresAt as string) > now;

// One row of "my tickets". Event data (title, place, org, tier name, event status) is read at request time from the
// event item, not copied into the ticket, so a recalled event shows up correctly without touching any ticket.
// canCancel comes from the same rule the cancel endpoint uses.
export const toTicketRow = (ticket: Item, event: Item | undefined, orgName: string | null, now: string) => {
  const tiers = (event?.tierSummary ?? []) as { tierId: string; name: string }[];
  return {
    eventId: ticket.eventId as string,
    orgId: ticket.orgId as string,
    orgName,
    title: (event?.title as string | undefined) ?? null,
    location: (event?.location as string | undefined) ?? null,
    startsAt: ticket.startsAt as string,
    endsAt: (event?.endsAt as string | undefined) ?? null,
    eventStatus: (event?.status as string | undefined) ?? null,
    tierId: ticket.tierId as string,
    tierName: tiers.find((t) => t.tierId === ticket.tierId)?.name ?? null,
    status: ticket.status as string,
    // For a held ticket this is the amount still to be paid.
    pricePaidCents: ticket.pricePaidCents as number,
    ...(ticket.status === "held" && { holdExpiresAt: ticket.holdExpiresAt as string }),
    ...(ticket.refundableUntil !== undefined && { refundableUntil: ticket.refundableUntil as string }),
    createdAt: ticket.createdAt as string,
    ...(ticket.confirmedAt !== undefined && { confirmedAt: ticket.confirmedAt as string }),
    ...(ticket.cancelledAt !== undefined && { cancelledAt: ticket.cancelledAt as string }),
    ...(ticket.checkedInAt !== undefined && { checkedInAt: ticket.checkedInAt as string }),
    canCancel: planCancel(ticket, event, now).action !== "refuse",
  };
};
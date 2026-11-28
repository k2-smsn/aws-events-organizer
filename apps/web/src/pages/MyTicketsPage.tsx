import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { Link } from "react-router";
import { useCancelTicket } from "../api/mutations";
import { useMyTickets } from "../api/queries";
import type { TicketRow } from "../api/types";
import { HoldCountdown } from "../components/HoldCountdown";
import { RefundNote } from "../components/RefundNote";
import { Badge, ErrorBox, primaryButton, secondaryButton, Spinner } from "../components/ui";
import { errorMessage, formatDateTime, formatPrice } from "../lib/format";
import { cancelConfirmText, cancelLabel, hasQrCode, ticketStatusLabel, ticketStatusTone } from "../lib/tickets";

const Row = ({ ticket, onCancel, onExpired, busy }: { ticket: TicketRow; onCancel: () => void; onExpired: () => void; busy: boolean }) => (
  <li className="space-y-2 rounded-lg border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={ticketStatusTone(ticket.status)}>{ticketStatusLabel(ticket.status)}</Badge>
      {ticket.eventStatus === "recalled" && <Badge tone="red">Event recalled</Badge>}
    </div>
    <Link to={`/events/${ticket.eventId}`} className="block text-lg font-semibold hover:text-indigo-700">
      {ticket.title ?? "Event"}
    </Link>
    <p className="text-sm text-slate-600">
      {ticket.orgName ?? "Unknown organization"} &middot; {formatDateTime(ticket.startsAt)}
      {ticket.location ? ` \u00B7 ${ticket.location}` : ""}
    </p>
    <p className="text-sm">
      {ticket.tierName ?? "Ticket"} &middot;{" "}
      {ticket.status === "held" ? `Amount due ${formatPrice(ticket.pricePaidCents)}` : formatPrice(ticket.pricePaidCents)}
    </p>
    {ticket.checkedInAt && <p className="text-sm font-medium text-green-800">Checked in {formatDateTime(ticket.checkedInAt)}</p>}
    {ticket.status === "held" && ticket.holdExpiresAt && (
      <p className="text-sm text-amber-800">
        <HoldCountdown expiresAt={ticket.holdExpiresAt} onExpired={onExpired} />
      </p>
    )}
    <div className="flex flex-wrap gap-2">
      {/* Paying happens on the event page: it asks the API for the PayMongo page. */}
      {ticket.status === "held" && (
        <Link to={`/events/${ticket.eventId}`} className={primaryButton}>
          Pay now
        </Link>
      )}
      {/* The QR code is drawn on the event page (it asks the API for the signed code). */}
      {hasQrCode(ticket.status, ticket.eventStatus, ticket.checkedInAt) && (
        <Link to={`/events/${ticket.eventId}`} className={primaryButton}>
          Show QR code
        </Link>
      )}
      {ticket.canCancel && (
        <button type="button" className={secondaryButton} disabled={busy} onClick={onCancel}>
          {cancelLabel(ticket)}
        </button>
      )}
    </div>
    <RefundNote ticket={ticket} />
  </li>
);

// The caller's tickets. Upcoming = soonest first, Past = latest first.
export const MyTicketsPage = () => {
  const [past, setPast] = useState(false);
  const { data, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useMyTickets(past);
  const cancel = useCancelTicket();
  const queryClient = useQueryClient();
  const tickets = data?.pages.flatMap((page) => page.tickets) ?? [];

  const reload = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["tickets"] });
  }, [queryClient]);

  const handleCancel = (ticket: TicketRow) => {
    if (!window.confirm(cancelConfirmText(ticket))) return;
    cancel.mutate(ticket.eventId);
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">My tickets</h1>
        <div className="flex items-center gap-2">
          <button type="button" className={secondaryButton} disabled={isFetching} onClick={() => void refetch()}>
            {isFetching ? "Refreshing..." : "Refresh"}
          </button>
          <div className="inline-flex overflow-hidden rounded-md border border-slate-300 text-sm">
            <button type="button" className={`px-3 py-1.5 ${!past ? "bg-indigo-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`} onClick={() => setPast(false)}>
              Upcoming
            </button>
            <button type="button" className={`px-3 py-1.5 ${past ? "bg-indigo-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`} onClick={() => setPast(true)}>
              Past
            </button>
          </div>
        </div>
      </div>

      {cancel.error && (
        <div className="mb-4">
          <ErrorBox>{errorMessage(cancel.error)}</ErrorBox>
        </div>
      )}
      {isPending && <Spinner />}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {data && tickets.length === 0 && !hasNextPage && (
        <p className="py-10 text-center text-sm text-slate-500">
          {past ? "No past tickets." : "No upcoming tickets."} A ticket you just got can take a moment to appear: press Refresh.
        </p>
      )}
      {tickets.length > 0 && (
        <ul className="space-y-3">
          {tickets.map((ticket) => (
            <Row key={ticket.eventId} ticket={ticket} onCancel={() => handleCancel(ticket)} onExpired={reload} busy={cancel.isPending} />
          ))}
        </ul>
      )}
      {hasNextPage && (
        <div className="mt-6 text-center">
          <button type="button" className={secondaryButton} disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {isFetchingNextPage ? "Loading..." : "Load more"}
          </button>
        </div>
      )}
    </div>
  );
};

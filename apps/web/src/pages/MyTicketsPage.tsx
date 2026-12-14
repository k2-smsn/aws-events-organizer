import { useQueryClient } from "@tanstack/react-query";
import { CalendarDays, MapPin, RefreshCw, Ticket } from "lucide-react";
import { useCallback, useState } from "react";
import { Link } from "react-router";
import { useCancelTicket } from "../api/mutations";
import { useMyTickets } from "../api/queries";
import type { TicketRow } from "../api/types";
import { HoldCountdown } from "../components/HoldCountdown";
import { RefundNote } from "../components/RefundNote";
import { Soon } from "../components/Soon";
import {
  Badge,
  Button,
  Card,
  CardSkeleton,
  ConfirmDialog,
  EmptyState,
  ErrorBox,
  LoadMore,
  PageHeader,
  PastToggle,
  primaryButton,
  TicketCard,
} from "../components/ui";
import { errorMessage, formatDateTime, formatPrice } from "../lib/format";
import { usePageTitle } from "../hooks/usePageTitle";
import { cancelDialog, cancelLabel, hasQrCode, ticketStatusLabel, ticketStatusTone } from "../lib/tickets";

const Row = ({ ticket, onCancel, onExpired, busy }: { ticket: TicketRow; onCancel: () => void; onExpired: () => void; busy: boolean }) => (
  <li>
    <TicketCard
      accent={ticket.status === "held" ? "border-warning/40" : ""}
      top={
        <>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={ticketStatusTone(ticket.status)}>{ticketStatusLabel(ticket.status)}</Badge>
            {ticket.eventStatus === "recalled" && <Badge tone="danger">Event recalled</Badge>}
          </div>
          <Link to={`/events/${ticket.eventId}`} className="block text-lg font-semibold tracking-tight text-ink hover:text-brand">
            {ticket.title ?? "Event"}
          </Link>
          <p className="text-sm text-ink-muted">{ticket.orgName ?? "Unknown organization"}</p>
          <p className="flex items-center gap-2 text-sm text-ink">
            <CalendarDays className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>
              {ticket.status !== "cancelled" && ticket.status !== "refunded" && <Soon startsAt={ticket.startsAt} endsAt={ticket.endsAt} />}
              {formatDateTime(ticket.startsAt)}
            </span>
          </p>
          {ticket.location && (
            <p className="flex items-center gap-2 text-sm text-ink-muted">
              <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
              {ticket.location}
            </p>
          )}
        </>
      }
      stub={
        <>
          <p className="text-sm font-medium tabular-nums text-ink">
            {ticket.tierName ?? "Ticket"} &middot;{" "}
            {ticket.status === "held" ? `Amount due ${formatPrice(ticket.pricePaidCents)}` : formatPrice(ticket.pricePaidCents)}
          </p>
          {ticket.checkedInAt && <p className="text-sm font-medium text-success">Checked in {formatDateTime(ticket.checkedInAt)}</p>}
          {ticket.status === "held" && ticket.holdExpiresAt && (
            <p className="text-sm text-warning">
              <HoldCountdown expiresAt={ticket.holdExpiresAt} onExpired={onExpired} />
            </p>
          )}
          <RefundNote ticket={ticket} />
          <div className="flex flex-wrap gap-2 pt-1 empty:hidden">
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
              <Button variant="secondary" disabled={busy} onClick={onCancel}>
                {cancelLabel(ticket)}
              </Button>
            )}
          </div>
        </>
      }
    />
  </li>
);

// The caller's tickets. Upcoming shows the soonest first, Past the latest first.
export const MyTicketsPage = () => {
  const [past, setPast] = useState(false);
  const { data, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useMyTickets(past);
  const cancel = useCancelTicket();
  const queryClient = useQueryClient();
  const tickets = data?.pages.flatMap((page) => page.tickets) ?? [];
  // The ticket the cancel dialog is asking about, or null when it is closed.
  const [asking, setAsking] = useState<TicketRow | null>(null);
  const dialog = asking ? cancelDialog(asking) : null;
  usePageTitle("My tickets");

  const reload = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: ["tickets"] });
  }, [queryClient]);

  const handleCancel = () => {
    if (!asking) return;
    cancel.mutate(asking.eventId, { onSettled: () => setAsking(null) });
  };

  return (
    <div>
      <PageHeader
        title="My tickets"
        actions={
          <>
            <Button variant="secondary" busy={isFetching && !isPending} busyLabel="Refreshing..." onClick={() => void refetch()}>
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
              Refresh
            </Button>
            <PastToggle past={past} onChange={setPast} />
          </>
        }
      />

      {cancel.error && (
        <div className="mb-4">
          <ErrorBox>{errorMessage(cancel.error)}</ErrorBox>
        </div>
      )}
      {isPending && (
        <div className="space-y-3">
          <CardSkeleton label="Loading tickets..." />
          <CardSkeleton label="Loading tickets..." />
        </div>
      )}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {data && tickets.length === 0 && !hasNextPage && (
        <Card>
          <EmptyState
            icon={<Ticket className="h-6 w-6" aria-hidden="true" />}
            title={past ? "No past tickets" : "No upcoming tickets"}
            action={
              past ? undefined : (
                <Link to="/" className={primaryButton}>
                  Find an event
                </Link>
              )
            }
          >
            A ticket you just got can take a moment to appear: press Refresh.
          </EmptyState>
        </Card>
      )}
      {tickets.length > 0 && (
        <ul className="space-y-3">
          {tickets.map((ticket) => (
            <Row key={ticket.eventId} ticket={ticket} onCancel={() => setAsking(ticket)} onExpired={reload} busy={cancel.isPending} />
          ))}
        </ul>
      )}
      <LoadMore hasNextPage={hasNextPage} loading={isFetchingNextPage} onLoad={() => void fetchNextPage()} />

      <ConfirmDialog
        open={asking !== null}
        title={dialog?.title ?? ""}
        confirmLabel={asking ? cancelLabel(asking) : ""}
        danger={dialog?.danger}
        busy={cancel.isPending}
        onConfirm={handleCancel}
        onClose={() => setAsking(null)}
      >
        <p>
          <span className="font-medium text-ink">{asking?.title ?? "Event"}</span>
        </p>
        <p className="mt-2">{dialog?.body}</p>
      </ConfirmDialog>
    </div>
  );
};

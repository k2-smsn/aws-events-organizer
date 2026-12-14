import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, CalendarDays, Clock, MapPin, Pencil } from "lucide-react";
import { useCallback, useState, type ReactNode } from "react";
import { Link, useLocation, useParams } from "react-router";
import { ApiError } from "../api/client";
import { useCancelTicket, useClaimTicket, useStartCheckout } from "../api/mutations";
import { useEvent, useMyMemberships } from "../api/queries";
import type { EventDetail, Tier } from "../api/types";
import { AttendancePanel } from "../components/AttendancePanel";
import { EventActions } from "../components/EventActions";
import { HoldCountdown } from "../components/HoldCountdown";
import { RecallPanel } from "../components/RecallPanel";
import { RefundNote } from "../components/RefundNote";
import { Soon } from "../components/Soon";
import { TicketQr } from "../components/TicketQr";
import { Badge, Button, Card, ConfirmDialog, ErrorBox, Notice, Skeleton, TicketCard } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { canSeeAttendance } from "../lib/attendance";
import { canRecall } from "../lib/event-form";
import { describeRefund, errorMessage, formatDateTime, formatPrice, visibilityLabel } from "../lib/format";
import { membershipFor } from "../lib/orgs";
import { cancelDialog, cancelLabel, checkoutNotice, checkoutReturn, hasQrCode, isActiveTicket, payLabel, tierAction } from "../lib/tickets";

const priceText = (tier: Tier): string => {
  if (tier.priceCents === null) return "Not available to you";
  const price = formatPrice(tier.priceCents);
  if (tier.earlyBirdActive && tier.earlyBirdUntil && tier.regularPriceCents !== null) {
    return `${price} (early bird until ${formatDateTime(tier.earlyBirdUntil)}, then ${formatPrice(tier.regularPriceCents)})`;
  }
  return price;
};

const availabilityText = (tier: Tier): string => {
  if (tier.soldOut) return "Sold out";
  if (tier.available === 0) return "None free right now (some are on hold, check back soon)";
  return `${tier.available} of ${tier.capacity} left`;
};

// One line of the When/Where box: an icon, a small label and its value.
const Fact = ({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) => (
  <div className="flex gap-3">
    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand-ink ring-1 ring-brand/15">{icon}</span>
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-ink-muted">{label}</dt>
      <dd className="text-sm text-ink">{children}</dd>
    </div>
  </div>
);

// The viewer's own ticket for this event, with what they can do about it.
const YourTicket = ({
  event,
  onCancel,
  onPay,
  onExpired,
  busy,
  paying,
}: {
  event: EventDetail;
  onCancel: () => void;
  onPay: () => void;
  onExpired: () => void;
  busy: boolean;
  paying: boolean;
}) => {
  const ticket = event.myTicket;
  if (!ticket) return null;
  const tierName = event.tiers.find((t) => t.tierId === ticket.tierId)?.name ?? "your tier";

  if (ticket.status === "held") {
    return (
      <Card className="space-y-3 border-warning/40">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone="warning">Awaiting payment</Badge>
          <p className="font-medium text-ink">{tierName}</p>
        </div>
        <p className="text-sm text-ink">Amount due: {formatPrice(ticket.pricePaidCents)}</p>
        <p className="text-sm text-ink">{ticket.holdExpiresAt && <HoldCountdown expiresAt={ticket.holdExpiresAt} onExpired={onExpired} />}</p>
        <div className="flex flex-wrap gap-2">
          <Button busy={paying} busyLabel={payLabel(ticket.pricePaidCents, true)} disabled={busy} onClick={onPay}>
            {payLabel(ticket.pricePaidCents, false)}
          </Button>
          {ticket.canCancel && (
            <Button variant="secondary" disabled={busy} onClick={onCancel}>
              {cancelLabel(ticket)}
            </Button>
          )}
        </div>
      </Card>
    );
  }

  if (ticket.status === "confirmed") {
    return (
      <TicketCard
        accent="border-success/40"
        top={
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="success">Your ticket</Badge>
            <p className="font-medium text-ink">{tierName}</p>
            <p className="text-sm tabular-nums text-ink-muted">{ticket.pricePaidCents === 0 ? "Free ticket" : `Paid ${formatPrice(ticket.pricePaidCents)}`}</p>
          </div>
        }
        stub={
          <div className="space-y-3">
            {ticket.checkedInAt && <p className="text-sm font-medium text-success">Checked in {formatDateTime(ticket.checkedInAt)}. Enjoy the event!</p>}
            {hasQrCode(ticket.status, event.status, ticket.checkedInAt) && <TicketQr eventId={event.eventId} />}
            <RefundNote ticket={ticket} />
            {ticket.canCancel && (
              <Button variant="secondary" disabled={busy} onClick={onCancel}>
                {cancelLabel(ticket)}
              </Button>
            )}
          </div>
        }
      />
    );
  }

  if (ticket.status === "refund_pending") {
    return (
      <Notice tone="warning">
        Your refund of {formatPrice(ticket.pricePaidCents)} for the {tierName} ticket is being processed. It can take a few days to reach you.
      </Notice>
    );
  }

  // cancelled or refunded: a history note; a new ticket can be bought below
  return (
    <Card className="text-sm text-ink-muted">
      {ticket.status === "refunded" ? "Your ticket was refunded. The money can take a few days to reach you." : `Your ticket was cancelled${ticket.cancelledAt ? ` on ${formatDateTime(ticket.cancelledAt)}` : ""}.`}
    </Card>
  );
};

// One event: details, the price THIS viewer pays per tier, how many tickets are left, and the viewer's own ticket.
export const EventDetailPage = () => {
  const { eventId = "" } = useParams();
  const returned = checkoutReturn(useLocation().search);
  const { data: event, error, isPending } = useEvent(eventId, returned === "success");
  const claim = useClaimTicket();
  const cancel = useCancelTicket();
  const pay = useStartCheckout();
  const queryClient = useQueryClient();
  const memberships = useMyMemberships();
  const [asking, setAsking] = useState(false);
  usePageTitle(event?.title ?? (error ? "Event" : null));

  // The countdown reached 0: reload now, and once more shortly after in case this computer's clock runs ahead of the server's.
  const reload = useCallback(() => {
    const run = () => {
      void queryClient.invalidateQueries({ queryKey: ["event", eventId] });
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
    };
    run();
    setTimeout(run, 3000);
  }, [queryClient, eventId]);

  if (isPending) return <Skeleton lines={6} label="Loading event..." />;
  if (error) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-3">
        <ErrorBox>{notFound ? "This event does not exist or you cannot see it." : errorMessage(error)}</ErrorBox>
        <Link to="/" className="text-sm font-medium text-brand hover:underline">
          Back to events
        </Link>
      </div>
    );
  }

  const now = Date.now();
  const started = new Date(event.startsAt).getTime() <= now;
  const ended = new Date(event.endsAt).getTime() <= now;
  const busy = claim.isPending || cancel.isPending || pay.isPending;
  // Officer tools: the editor link for event managers, the recall panel for people with events.recall in this org, the
  // attendance dashboard for people with dashboard.view.
  const orgPermissions = membershipFor(memberships.data?.memberships ?? [], event.orgId)?.permissions ?? [];
  const showRecall = canRecall(event, orgPermissions, now);
  const showAttendance = canSeeAttendance(orgPermissions);
  const actionError = claim.error ?? cancel.error ?? pay.error;
  const notice = checkoutNotice(returned, event.myTicket);
  const dialog = event.myTicket ? cancelDialog(event.myTicket) : null;

  // Only one action's error is shown at a time: starting an action clears the errors of the other two.
  const clearOthers = (current: { reset: () => void }) => [claim, cancel, pay].forEach((m) => m !== current && m.reset());

  // The dialog stays open (busy) until the server answers; an error then shows above the tickets.
  const handleCancel = () => {
    clearOthers(cancel);
    cancel.mutate(eventId, { onSettled: () => setAsking(false) });
  };
  // The server makes (or finds) the PayMongo page; the browser then leaves for it. A success return brings the student back here.
  const handlePay = () => {
    clearOthers(pay);
    pay.mutate(eventId, { onSuccess: (result) => window.location.assign(result.checkoutUrl) });
  };
  const handleClaim = (tierId: string) => {
    clearOthers(claim);
    claim.mutate({ eventId, tierId });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 text-sm font-medium">
        <Link to="/" className="inline-flex items-center gap-1 text-brand hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          All events
        </Link>
        {event.canManage && (
          <Link
            to={`/orgs/${encodeURIComponent(event.orgId)}/events/${encodeURIComponent(event.eventId)}/edit`}
            className="inline-flex items-center gap-1 text-brand hover:underline"
          >
            <Pencil className="h-4 w-4" aria-hidden="true" />
            Manage event
          </Link>
        )}
      </div>

      {event.status === "recalled" && (
        <ErrorBox>
          <p className="font-medium">This event was recalled by the organizers.</p>
          {event.recallReason && <p className="mt-1">Reason: {event.recallReason}</p>}
          {event.recalledAt && <p className="mt-1 text-xs">Recalled on {formatDateTime(event.recalledAt)}</p>}
        </ErrorBox>
      )}

      {event.coverUrl && <img src={event.coverUrl} alt="" className="aspect-[3/1] w-full rounded-2xl object-cover shadow-raised" />}

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Badge tone={event.visibility === "members" ? "warning" : "neutral"}>{visibilityLabel(event.visibility)}</Badge>
          {event.soldOut && <Badge tone="danger">Sold out</Badge>}
          {started && event.status !== "recalled" && <Badge>Already started</Badge>}
        </div>
        <h1 className="text-3xl font-semibold tracking-tight text-ink sm:text-4xl">{event.title}</h1>
        <p className="mt-1 text-ink-muted">{event.orgName ?? "Unknown organization"}</p>
      </div>

      <Card>
        <dl className="grid gap-4 sm:grid-cols-3">
          <Fact icon={<CalendarDays className="h-5 w-5" aria-hidden="true" />} label="Starts">
            <Soon startsAt={event.startsAt} endsAt={event.endsAt} />
            {formatDateTime(event.startsAt)}
          </Fact>
          <Fact icon={<Clock className="h-5 w-5" aria-hidden="true" />} label="Ends">
            {formatDateTime(event.endsAt)}
          </Fact>
          <Fact icon={<MapPin className="h-5 w-5" aria-hidden="true" />} label="Where">
            {event.location}
          </Fact>
        </dl>
      </Card>

      <EventActions event={event} ended={ended} />

      {event.description && <p className="whitespace-pre-line leading-relaxed text-ink">{event.description}</p>}

      <section className="space-y-3">
        <h2 className="text-xl font-semibold tracking-tight text-ink">Tickets</h2>
        {actionError && <ErrorBox>{errorMessage(actionError)}</ErrorBox>}
        {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
        <YourTicket event={event} onCancel={() => setAsking(true)} onPay={handlePay} onExpired={reload} busy={busy} paying={pay.isPending} />
        <Card flush>
          <ul className="divide-y divide-line">
            {event.tiers.map((tier) => {
              const action = tierAction(event, tier, now);
              return (
                <li key={tier.tierId} className="flex flex-col gap-2 p-4 transition-colors hover:bg-subtle/50 sm:flex-row sm:items-center sm:justify-between sm:p-5">
                  <div>
                    <p className="font-medium text-ink">{tier.name}</p>
                    <p className="text-sm text-ink-muted">{availabilityText(tier)}</p>
                  </div>
                  <div className="flex flex-col gap-2 sm:items-end">
                    <p className="text-sm font-semibold tabular-nums text-brand">{priceText(tier)}</p>
                    {action.kind === "buy" && (
                      <Button busy={claim.isPending && claim.variables?.tierId === tier.tierId} busyLabel="Working..." disabled={busy} onClick={() => handleClaim(tier.tierId)}>
                        {action.label}
                      </Button>
                    )}
                    {action.kind === "yours" && event.myTicket && isActiveTicket(event.myTicket) && <Badge tone="success">Your ticket</Badge>}
                    {action.kind === "none" && action.reason && <span className="text-sm text-ink-muted">{action.reason}</span>}
                  </div>
                </li>
              );
            })}
          </ul>
        </Card>
        <p className="text-sm text-ink-muted">{describeRefund(event.refundPolicy)}</p>
      </section>

      {showAttendance && <AttendancePanel orgId={event.orgId} eventId={event.eventId} />}

      {showRecall && <RecallPanel event={event} />}

      {event.myTicket && dialog && (
        <ConfirmDialog
          open={asking}
          title={dialog.title}
          confirmLabel={cancelLabel(event.myTicket)}
          danger={dialog.danger}
          busy={cancel.isPending}
          onConfirm={handleCancel}
          onClose={() => setAsking(false)}
        >
          <p>
            <span className="font-medium text-ink">{event.title}</span>
          </p>
          <p className="mt-2">{dialog.body}</p>
        </ConfirmDialog>
      )}
    </div>
  );
};

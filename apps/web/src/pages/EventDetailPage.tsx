import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { Link, useLocation, useParams } from "react-router";
import { ApiError } from "../api/client";
import { useCancelTicket, useClaimTicket, useStartCheckout } from "../api/mutations";
import { useEvent, useMyMemberships } from "../api/queries";
import type { EventDetail, Tier } from "../api/types";
import { HoldCountdown } from "../components/HoldCountdown";
import { RecallPanel } from "../components/RecallPanel";
import { RefundNote } from "../components/RefundNote";
import { TicketQr } from "../components/TicketQr";
import { Badge, ErrorBox, primaryButton, secondaryButton, Spinner } from "../components/ui";
import { canRecall } from "../lib/event-form";
import { describeRefund, errorMessage, formatDateTime, formatPrice, visibilityLabel } from "../lib/format";
import { membershipFor } from "../lib/orgs";
import { cancelConfirmText, cancelLabel, checkoutNotice, checkoutReturn, hasQrCode, isActiveTicket, payLabel, tierAction } from "../lib/tickets";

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
      <div className="space-y-3 rounded-lg border border-amber-300 bg-amber-50 p-4">
        <p className="font-medium">You are holding a ticket ({tierName})</p>
        <p className="text-sm">Amount due: {formatPrice(ticket.pricePaidCents)}</p>
        <p className="text-sm">{ticket.holdExpiresAt && <HoldCountdown expiresAt={ticket.holdExpiresAt} onExpired={onExpired} />}</p>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={primaryButton} disabled={busy} onClick={onPay}>
            {payLabel(ticket.pricePaidCents, paying)}
          </button>
          {ticket.canCancel && (
            <button type="button" className={secondaryButton} disabled={busy} onClick={onCancel}>
              {cancelLabel(ticket)}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (ticket.status === "confirmed") {
    return (
      <div className="space-y-2 rounded-lg border border-green-300 bg-green-50 p-4">
        <p className="font-medium">You have a ticket ({tierName})</p>
        <p className="text-sm">{ticket.pricePaidCents === 0 ? "Free ticket" : `Paid ${formatPrice(ticket.pricePaidCents)}`}</p>
        {ticket.checkedInAt && <p className="text-sm font-medium text-green-800">Checked in {formatDateTime(ticket.checkedInAt)}. Enjoy the event!</p>}
        {hasQrCode(ticket.status, event.status, ticket.checkedInAt) && <TicketQr eventId={event.eventId} />}
        {ticket.canCancel && (
          <button type="button" className={secondaryButton} disabled={busy} onClick={onCancel}>
            {cancelLabel(ticket)}
          </button>
        )}
        <RefundNote ticket={ticket} />
      </div>
    );
  }

  if (ticket.status === "refund_pending") {
    return (
      <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm">
        Your refund of {formatPrice(ticket.pricePaidCents)} for the {tierName} ticket is being processed. It can take a few days to reach you.
      </div>
    );
  }

  // cancelled or refunded: a history note; a new ticket can be bought below
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-700">
      {ticket.status === "refunded" ? "Your ticket was refunded. The money can take a few days to reach you." : `Your ticket was cancelled${ticket.cancelledAt ? ` on ${formatDateTime(ticket.cancelledAt)}` : ""}.`}
    </div>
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

  // The countdown reached 0: reload now, and once more shortly after in case this computer's clock runs ahead of the server's.
  const reload = useCallback(() => {
    const run = () => {
      void queryClient.invalidateQueries({ queryKey: ["event", eventId] });
      void queryClient.invalidateQueries({ queryKey: ["tickets"] });
    };
    run();
    setTimeout(run, 3000);
  }, [queryClient, eventId]);

  if (isPending) return <Spinner />;
  if (error) {
    const notFound = error instanceof ApiError && error.status === 404;
    return (
      <div className="space-y-3">
        <ErrorBox>{notFound ? "This event does not exist or you cannot see it." : errorMessage(error)}</ErrorBox>
        <Link to="/" className="text-sm font-medium text-indigo-700 hover:underline">
          Back to events
        </Link>
      </div>
    );
  }

  const now = Date.now();
  const started = new Date(event.startsAt).getTime() <= now;
  const busy = claim.isPending || cancel.isPending || pay.isPending;
  // Officer tools: the editor link for event managers, the recall panel for people with events.recall in this org.
  const orgPermissions = membershipFor(memberships.data?.memberships ?? [], event.orgId)?.permissions ?? [];
  const showRecall = canRecall(event, orgPermissions, now);
  const actionError = claim.error ?? cancel.error ?? pay.error;
  const notice = checkoutNotice(returned, event.myTicket);

  // Only one action's error is shown at a time: starting an action clears the errors of the other two.
  const clearOthers = (current: { reset: () => void }) => [claim, cancel, pay].forEach((m) => m !== current && m.reset());

  const handleCancel = () => {
    if (!event.myTicket || !window.confirm(cancelConfirmText(event.myTicket))) return;
    clearOthers(cancel);
    cancel.mutate(eventId);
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
      <div className="flex flex-wrap items-center gap-4 text-sm font-medium">
        <Link to="/" className="text-indigo-700 hover:underline">
          &larr; All events
        </Link>
        {event.canManage && (
          <Link to={`/orgs/${encodeURIComponent(event.orgId)}/events/${encodeURIComponent(event.eventId)}/edit`} className="text-indigo-700 hover:underline">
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

      {event.coverUrl && <img src={event.coverUrl} alt="" className="aspect-[3/1] w-full rounded-lg object-cover" />}

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <Badge tone={event.visibility === "members" ? "amber" : "slate"}>{visibilityLabel(event.visibility)}</Badge>
          {event.soldOut && <Badge tone="red">Sold out</Badge>}
          {started && event.status !== "recalled" && <Badge>Already started</Badge>}
        </div>
        <h1 className="text-3xl font-semibold">{event.title}</h1>
        <p className="mt-1 text-slate-600">{event.orgName ?? "Unknown organization"}</p>
      </div>

      <dl className="grid gap-4 rounded-lg border border-slate-200 bg-white p-4 text-sm sm:grid-cols-3">
        <div>
          <dt className="font-medium text-slate-500">Starts</dt>
          <dd>{formatDateTime(event.startsAt)}</dd>
        </div>
        <div>
          <dt className="font-medium text-slate-500">Ends</dt>
          <dd>{formatDateTime(event.endsAt)}</dd>
        </div>
        <div>
          <dt className="font-medium text-slate-500">Where</dt>
          <dd>{event.location}</dd>
        </div>
      </dl>

      {event.description && <p className="whitespace-pre-line text-slate-800">{event.description}</p>}

      <section className="space-y-3">
        <h2 className="text-xl font-semibold">Tickets</h2>
        {actionError && <ErrorBox>{errorMessage(actionError)}</ErrorBox>}
        {notice && (
          <div
            className={`rounded-lg border p-4 text-sm ${notice.tone === "green" ? "border-green-300 bg-green-50" : "border-amber-300 bg-amber-50"}`}
            role="status"
          >
            {notice.text}
          </div>
        )}
        <YourTicket event={event} onCancel={handleCancel} onPay={handlePay} onExpired={reload} busy={busy} paying={pay.isPending} />
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {event.tiers.map((tier) => {
            const action = tierAction(event, tier, now);
            return (
              <li key={tier.tierId} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="font-medium">{tier.name}</p>
                  <p className="text-sm text-slate-600">{availabilityText(tier)}</p>
                </div>
                <div className="flex flex-col gap-2 sm:items-end">
                  <p className="text-sm font-medium text-indigo-700">{priceText(tier)}</p>
                  {action.kind === "buy" && (
                    <button type="button" className={primaryButton} disabled={busy} onClick={() => handleClaim(tier.tierId)}>
                      {claim.isPending && claim.variables?.tierId === tier.tierId ? "Working..." : action.label}
                    </button>
                  )}
                  {action.kind === "yours" && event.myTicket && isActiveTicket(event.myTicket) && <Badge tone="green">Your ticket</Badge>}
                  {action.kind === "none" && action.reason && <span className="text-sm text-slate-500">{action.reason}</span>}
                </div>
              </li>
            );
          })}
        </ul>
        <p className="text-sm text-slate-600">{describeRefund(event.refundPolicy)}</p>
      </section>

      {showRecall && <RecallPanel event={event} />}
    </div>
  );
};

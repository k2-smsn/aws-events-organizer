import { Link, useParams } from "react-router";
import { ApiError } from "../api/client";
import { useEvent } from "../api/queries";
import type { Tier } from "../api/types";
import { Badge, ErrorBox, Spinner } from "../components/ui";
import { describeRefund, errorMessage, formatDateTime, formatPrice, visibilityLabel } from "../lib/format";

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

// One event: details, the price THIS viewer pays per tier, and how many tickets are left. Read-only for now.
export const EventDetailPage = () => {
  const { eventId = "" } = useParams();
  const { data: event, error, isPending } = useEvent(eventId);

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

  const started = new Date(event.startsAt).getTime() <= Date.now();

  return (
    <div className="space-y-6">
      <Link to="/" className="text-sm font-medium text-indigo-700 hover:underline">
        &larr; All events
      </Link>

      {event.status === "recalled" && (
        <ErrorBox>
          <p className="font-medium">This event was recalled by the organizers.</p>
          {event.recallReason && <p className="mt-1">Reason: {event.recallReason}</p>}
          {event.recalledAt && <p className="mt-1 text-xs">Recalled on {formatDateTime(event.recalledAt)}</p>}
        </ErrorBox>
      )}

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

      <section>
        <h2 className="mb-2 text-xl font-semibold">Tickets</h2>
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {event.tiers.map((tier) => (
            <li key={tier.tierId} className="flex flex-col gap-1 p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium">{tier.name}</p>
                <p className="text-sm text-slate-600">{availabilityText(tier)}</p>
              </div>
              <p className="text-sm font-medium text-indigo-700">{priceText(tier)}</p>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-sm text-slate-600">{describeRefund(event.refundPolicy)}</p>
      </section>
    </div>
  );
};

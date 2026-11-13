import { useState } from "react";
import { Link } from "react-router";
import { useEvents } from "../api/queries";
import type { EventCard } from "../api/types";
import { Badge, ErrorBox, secondaryButton, Spinner } from "../components/ui";
import { errorMessage, formatDateTime, formatPrice } from "../lib/format";

const Card = ({ event }: { event: EventCard }) => (
  <Link to={`/events/${event.eventId}`} className="block rounded-lg border border-slate-200 bg-white p-4 shadow-sm transition hover:border-indigo-300 hover:shadow">
    <div className="mb-1 flex flex-wrap items-center gap-2">
      {event.visibility === "members" && <Badge tone="amber">Members only</Badge>}
      {event.soldOut && <Badge tone="red">Sold out</Badge>}
      {event.earlyBirdActive && <Badge tone="green">Early bird</Badge>}
    </div>
    <h2 className="text-lg font-semibold">{event.title}</h2>
    <p className="text-sm text-slate-600">{event.orgName ?? "Unknown organization"}</p>
    <p className="mt-2 text-sm">{formatDateTime(event.startsAt)}</p>
    <p className="text-sm text-slate-600">{event.location}</p>
    {event.fromPriceCents !== null && (
      <p className="mt-2 text-sm font-medium text-indigo-700">
        {event.fromPriceCents === 0 ? "Free" : `From ${formatPrice(event.fromPriceCents)}`}
      </p>
    )}
  </Link>
);

// The list of published events: upcoming (soonest first) or past (latest first), 12 at a time.
export const EventsPage = () => {
  const [past, setPast] = useState(false);
  const { data, error, isPending, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useEvents(past);
  const events = data?.pages.flatMap((page) => page.events) ?? [];

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Events</h1>
        <div className="inline-flex overflow-hidden rounded-md border border-slate-300 text-sm">
          <button type="button" className={`px-3 py-1.5 ${!past ? "bg-indigo-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`} onClick={() => setPast(false)}>
            Upcoming
          </button>
          <button type="button" className={`px-3 py-1.5 ${past ? "bg-indigo-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`} onClick={() => setPast(true)}>
            Past
          </button>
        </div>
      </div>

      {isPending && <Spinner />}
      {error && (
        <div className="space-y-3">
          <ErrorBox>{errorMessage(error)}</ErrorBox>
          <button type="button" className={secondaryButton} onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}
      {data && events.length === 0 && !hasNextPage && <p className="py-10 text-center text-sm text-slate-500">{past ? "No past events." : "No upcoming events yet."}</p>}
      {events.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {events.map((event) => (
            <Card key={event.eventId} event={event} />
          ))}
        </div>
      )}
      {/* A page can come back shorter than the limit (hidden events are dropped), so "Load more" depends on the cursor only. */}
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

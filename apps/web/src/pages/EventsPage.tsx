import { useState } from "react";
import { useEvents } from "../api/queries";
import { EventCardLink } from "../components/EventCardLink";
import { ErrorBox, PastToggle, secondaryButton, Spinner } from "../components/ui";
import { errorMessage } from "../lib/format";

// The list of published events: upcoming (soonest first) or past (latest first), 12 at a time.
export const EventsPage = () => {
  const [past, setPast] = useState(false);
  const { data, error, isPending, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useEvents(past);
  const events = data?.pages.flatMap((page) => page.events) ?? [];

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Events</h1>
        <PastToggle past={past} onChange={setPast} />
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
      {data && events.length === 0 && !hasNextPage && <p className="py-10 text-center text-sm text-ink-muted">{past ? "No past events." : "No upcoming events yet."}</p>}
      {events.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {events.map((event) => (
            <EventCardLink key={event.eventId} event={event} />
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

import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { useEvents } from "../api/queries";
import { EventCardLink } from "../components/EventCardLink";
import { Button, Card, CardSkeleton, EmptyState, ErrorBox, LoadMore, PageHeader, PastToggle } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { errorMessage } from "../lib/format";

// The list of published events: upcoming (soonest first) or past (latest first), 12 at a time.
export const EventsPage = () => {
  const [past, setPast] = useState(false);
  const { data, error, isPending, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useEvents(past);
  const events = data?.pages.flatMap((page) => page.events) ?? [];
  usePageTitle("Events");

  return (
    <div>
      <PageHeader title="Events" subtitle="What is on at the orgs on campus." actions={<PastToggle past={past} onChange={setPast} />} />

      {isPending && (
        <div className="grid gap-4 sm:grid-cols-2">
          {[0, 1, 2, 3].map((i) => (
            <CardSkeleton key={i} cover label="Loading events..." />
          ))}
        </div>
      )}
      {error && (
        <div className="space-y-3">
          <ErrorBox>{errorMessage(error)}</ErrorBox>
          <Button variant="secondary" onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      )}
      {data && events.length === 0 && !hasNextPage && (
        <Card>
          <EmptyState icon={<CalendarDays className="h-6 w-6" aria-hidden="true" />} title={past ? "No past events" : "No upcoming events yet"}>
            {past ? "Events that have ended show up here." : "When an org publishes an event, it shows up here."}
          </EmptyState>
        </Card>
      )}
      {events.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {events.map((event) => (
            <EventCardLink key={event.eventId} event={event} />
          ))}
        </div>
      )}
      <LoadMore hasNextPage={hasNextPage} loading={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </div>
  );
};

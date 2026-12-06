import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useOrgEvents } from "../../api/queries";
import { EventCardLink } from "../../components/EventCardLink";
import { Card, EmptyState, ErrorBox, LoadMore, PastToggle, primaryButton, Skeleton } from "../../components/ui";
import { errorMessage } from "../../lib/format";

// The org's events. Event managers also see drafts and recalled events (the API decides what each viewer gets).
export const EventsTab = ({ orgId }: { orgId: string }) => {
  const [past, setPast] = useState(false);
  const { data, error, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } = useOrgEvents(orgId, past);
  const events = data?.pages.flatMap((page) => page.events) ?? [];
  const canManage = data?.pages[0]?.canManage === true;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PastToggle past={past} onChange={setPast} />
        {canManage && (
          <Link to={`/orgs/${encodeURIComponent(orgId)}/events/new`} className={primaryButton}>
            New event
          </Link>
        )}
      </div>
      {isPending && <Skeleton lines={4} />}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {data && events.length === 0 && !hasNextPage && (
        <Card>
          <EmptyState icon={<CalendarDays className="h-6 w-6" />} title={past ? "No past events" : "No upcoming events"}>
            {past ? "Events that already started show here." : canManage ? "Make one with New event: it starts as a draft only managers see." : "New events show here once they are published."}
          </EmptyState>
        </Card>
      )}
      {events.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {events.map((event) => (
            <EventCardLink key={event.eventId} event={event} showOrg={false} />
          ))}
        </div>
      )}
      <LoadMore hasNextPage={hasNextPage} loading={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </div>
  );
};

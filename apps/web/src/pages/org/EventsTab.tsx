import { useState } from "react";
import { Link } from "react-router";
import { useOrgEvents } from "../../api/queries";
import { EventCardLink } from "../../components/EventCardLink";
import { ErrorBox, PastToggle, primaryButton, secondaryButton, Spinner } from "../../components/ui";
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
      {isPending && <Spinner />}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {data && events.length === 0 && !hasNextPage && <p className="py-6 text-center text-sm text-ink-muted">{past ? "No past events." : "No upcoming events."}</p>}
      {events.length > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          {events.map((event) => (
            <EventCardLink key={event.eventId} event={event} showOrg={false} />
          ))}
        </div>
      )}
      {hasNextPage && (
        <div className="text-center">
          <button type="button" className={secondaryButton} disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {isFetchingNextPage ? "Loading..." : "Load more"}
          </button>
        </div>
      )}
    </div>
  );
};

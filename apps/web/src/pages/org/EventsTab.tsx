import { useState } from "react";
import { useOrgEvents } from "../../api/queries";
import { EventCardLink } from "../../components/EventCardLink";
import { ErrorBox, PastToggle, secondaryButton, Spinner } from "../../components/ui";
import { errorMessage } from "../../lib/format";

// The org's events. Event managers also see drafts and recalled events (the API decides what each viewer gets).
export const EventsTab = ({ orgId }: { orgId: string }) => {
  const [past, setPast] = useState(false);
  const { data, error, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } = useOrgEvents(orgId, past);
  const events = data?.pages.flatMap((page) => page.events) ?? [];

  return (
    <div className="space-y-4">
      <PastToggle past={past} onChange={setPast} />
      {isPending && <Spinner />}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {data && events.length === 0 && !hasNextPage && <p className="py-6 text-center text-sm text-slate-500">{past ? "No past events." : "No upcoming events."}</p>}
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

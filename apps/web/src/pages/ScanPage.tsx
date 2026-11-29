import { Link } from "react-router";
import { useMyMemberships, useOrgEventsForScan } from "../api/queries";
import { ErrorBox, Spinner } from "../components/ui";
import { errorMessage, formatDateTime } from "../lib/format";
import { CHECK_IN_LEAD_HOURS, openEvents, scanOrgIds } from "../lib/scan";
import { useNow } from "../lib/useNow";

// Step 1 of checking people in: pick the event. Lists the events of every org where the user may scan, that are inside the
// check-in window right now (the API checks again on every scan).
export const ScanPage = () => {
  const memberships = useMyMemberships();
  const orgIds = scanOrgIds(memberships.data?.memberships ?? []);
  const { events, isPending, error } = useOrgEventsForScan(orgIds);
  const now = useNow(30_000);
  const open = openEvents(events, now);

  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Check-in</h1>
      {memberships.isPending && <Spinner />}
      {memberships.error && <ErrorBox>{errorMessage(memberships.error)}</ErrorBox>}
      {memberships.data && orgIds.length === 0 && <p className="text-sm text-slate-600">You are not allowed to check people in for any organization.</p>}
      {orgIds.length > 0 && isPending && <Spinner />}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {orgIds.length > 0 && !isPending && open.length === 0 && (
        <p className="text-sm text-slate-600">
          No event is open for check-in right now. Check-in opens {CHECK_IN_LEAD_HOURS} hours before an event starts and closes when it ends.
        </p>
      )}
      <ul className="space-y-3">
        {open.map((event) => (
          <li key={event.eventId}>
            <Link to={`/scan/${event.eventId}`} className="block rounded-lg border border-slate-200 bg-white p-4 shadow-sm transition hover:border-indigo-300 hover:shadow">
              <h2 className="text-lg font-semibold">{event.title}</h2>
              <p className="text-sm text-slate-600">{event.orgName ?? "Unknown organization"}</p>
              <p className="mt-1 text-sm">{formatDateTime(event.startsAt)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
};

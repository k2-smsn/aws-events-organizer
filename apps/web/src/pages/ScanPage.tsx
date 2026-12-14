import { Link } from "react-router";
import { useMyMemberships, useOrgEventsForScan } from "../api/queries";
import { ScanLine } from "lucide-react";
import { Card, EmptyState, ErrorBox, PageHeader, Skeleton } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { errorMessage, formatDateTime } from "../lib/format";
import { CHECK_IN_LEAD_HOURS, openEvents, scanOrgIds } from "../lib/scan";
import { useNow } from "../hooks/useNow";

// The first screen of checking people in: pick the event. Lists the events of every org where the user may scan that are
// inside the check in window right now. The API checks again on every scan.
export const ScanPage = () => {
  usePageTitle("Scan tickets");
  const memberships = useMyMemberships();
  const orgIds = scanOrgIds(memberships.data?.memberships ?? []);
  const { events, isPending, error } = useOrgEventsForScan(orgIds);
  const now = useNow(30_000);
  const open = openEvents(events, now);

  return (
    <div className="space-y-4">
      <PageHeader title="Check-in" subtitle="Pick the event you are checking people in for." />
      {(memberships.isPending || (orgIds.length > 0 && isPending)) && <Skeleton lines={3} />}
      {memberships.error && <ErrorBox>{errorMessage(memberships.error)}</ErrorBox>}
      {memberships.data && orgIds.length === 0 && (
        <Card>
          <EmptyState icon={<ScanLine className="h-6 w-6" />} title="No check-in access">
            You are not allowed to check people in for any organization.
          </EmptyState>
        </Card>
      )}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {orgIds.length > 0 && !isPending && open.length === 0 && (
        <Card>
          <EmptyState icon={<ScanLine className="h-6 w-6" />} title="No event open for check-in">
            Check-in opens {CHECK_IN_LEAD_HOURS} hours before an event starts and closes when it ends.
          </EmptyState>
        </Card>
      )}
      <ul className="space-y-3">
        {open.map((event) => (
          <li key={event.eventId}>
            <Link to={`/scan/${event.eventId}`} className="block rounded-xl border border-line bg-surface p-4 shadow-sm transition hover:border-brand/40 hover:shadow sm:p-5">
              <h2 className="text-lg font-semibold text-ink">{event.title}</h2>
              <p className="text-sm text-ink-muted">{event.orgName ?? "Unknown organization"}</p>
              <p className="mt-1 text-sm text-ink">{formatDateTime(event.startsAt)}</p>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
};

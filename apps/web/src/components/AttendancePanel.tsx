import { Users } from "lucide-react";
import { useState } from "react";
import { useAttendance } from "../api/queries";
import type { AttendanceCounts, Holder } from "../api/types";
import { checkedInText, claimedText, heldText, holderBadge } from "../lib/attendance";
import { errorMessage, formatPrice } from "../lib/format";
import { Badge, Button, EmptyState, ErrorBox, LoadMore, Section, Segmented, Skeleton } from "./ui";

// The attendance dashboard on the event page, for officers with dashboard.view: the counts, in total and per tier when there
// are several, and the ticket holders, names A to Z. It does not reload by itself. Refresh asks again, which is cheaper than
// polling, and during check in the officer presses it when they want the door count.
export const AttendancePanel = ({ orgId, eventId }: { orgId: string; eventId: string }) => {
  const [show, setShow] = useState<"current" | "all">("current");
  const { data, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useAttendance(orgId, eventId, show === "all");

  const refresh = (
    <Button variant="secondary" busy={isFetching && !isFetchingNextPage} busyLabel="Refreshing..." onClick={() => void refetch()}>
      Refresh
    </Button>
  );

  return (
    <Section title="Attendance" actions={refresh}>
      {isPending ? (
        <Skeleton lines={4} label="Loading attendance..." />
      ) : error ? (
        <ErrorBox>{errorMessage(error)}</ErrorBox>
      ) : (
        <div className="space-y-4">
          <Counts counts={data.pages[0].totals} />
          {data.pages[0].tiers.length > 1 && (
            <ul className="divide-y divide-line rounded-lg border border-line text-sm">
              {data.pages[0].tiers.map((tier) => (
                <li key={tier.tierId} className="flex flex-wrap justify-between gap-2 p-3">
                  <span className="font-medium text-ink">{tier.name}</span>
                  <span className="text-ink-muted">
                    {claimedText(tier)}, {checkedInText(tier)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-medium text-ink">Ticket holders</h3>
            <Segmented
              options={["current", "all"]}
              labels={{ current: "Current", all: "Include cancelled" }}
              ariaLabels={{ current: "Current tickets", all: "Include cancelled and refunded tickets" }}
              value={show}
              onChange={setShow}
            />
          </div>
          <Holders holders={data.pages.flatMap((page) => page.holders)} />
          <LoadMore hasNextPage={hasNextPage} loading={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
        </div>
      )}
    </Section>
  );
};

const Counts = ({ counts }: { counts: AttendanceCounts }) => {
  const held = heldText(counts);
  return (
    <div className="space-y-1">
      <div className="grid gap-2 sm:grid-cols-2">
        <p className="rounded-lg border border-line bg-subtle p-3 text-sm font-semibold text-ink">{claimedText(counts)}</p>
        <p className="rounded-lg border border-line bg-subtle p-3 text-sm font-semibold text-ink">{checkedInText(counts)}</p>
      </div>
      {held && <p className="text-sm text-ink-muted">{held}</p>}
    </div>
  );
};

const Holders = ({ holders }: { holders: Holder[] }) => {
  if (holders.length === 0) {
    return (
      <EmptyState icon={<Users className="h-6 w-6" />} title="No ticket holders yet">
        Students who claim or buy a ticket show here.
      </EmptyState>
    );
  }
  return (
    <ul className="divide-y divide-line rounded-lg border border-line" aria-label="Ticket holders">
      {holders.map((h, i) => {
        const badge = holderBadge(h);
        return (
          <li key={i} className="flex flex-col gap-1 p-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium text-ink">{h.name}</p>
              <p className="text-sm text-ink-muted">
                {h.tierName}, {formatPrice(h.pricePaidCents)}
              </p>
            </div>
            <Badge tone={badge.tone}>{badge.label}</Badge>
          </li>
        );
      })}
    </ul>
  );
};

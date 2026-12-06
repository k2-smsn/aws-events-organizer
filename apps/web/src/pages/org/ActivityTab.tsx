import { History } from "lucide-react";
import { useState } from "react";
import { useOrgLogs } from "../../api/queries";
import type { LogRow } from "../../api/types";
import { Card, EmptyState, ErrorBox, LoadMore, Skeleton } from "../../components/ui";
import { changeLines, detailLines } from "../../lib/activity";
import { errorMessage } from "../../lib/format";
import { formatPh } from "../../lib/ph-time";

// The org's activity log (logs.view): who did what and when, newest first. Edits can show each changed field; creations and
// one-off actions (a recall, a deactivation) show what they were made with. Nothing here can be changed.
export const ActivityTab = ({ orgId }: { orgId: string }) => {
  const { data, error, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } = useOrgLogs(orgId);
  const entries = data?.pages.flatMap((page) => page.entries) ?? [];

  if (isPending) return <Skeleton lines={5} />;
  if (error) return <ErrorBox>{errorMessage(error)}</ErrorBox>;
  if (entries.length === 0) {
    return (
      <Card>
        <EmptyState icon={<History className="h-6 w-6" />} title="No activity yet">
          Every change an officer makes to the org, its members or its events is listed here.
        </EmptyState>
      </Card>
    );
  }
  return (
    <div>
      <Card flush>
        <ul className="divide-y divide-line">
          {entries.map((entry) => (
            <Entry key={entry.id} entry={entry} />
          ))}
        </ul>
      </Card>
      <LoadMore hasNextPage={hasNextPage} loading={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </div>
  );
};

const Entry = ({ entry }: { entry: LogRow }) => {
  const [open, setOpen] = useState(false);
  const changes = changeLines(entry.changes);
  const details = detailLines(entry.details);
  return (
    <li className="space-y-1 px-4 py-3">
      <p className="text-sm text-ink">{entry.text}</p>
      <p className="text-xs text-ink-muted">{formatPh(entry.at)}</p>
      {details.length > 0 && (
        <dl className="mt-1 space-y-0.5 text-sm">
          {details.map((d) => (
            <div key={d.label} className="flex flex-wrap gap-x-2">
              <dt className="text-ink-muted">{d.label}:</dt>
              <dd className="min-w-0 break-words text-ink">{d.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {changes.length > 0 && (
        <>
          <button type="button" className="text-sm font-medium text-brand hover:underline" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
            {open ? "Hide changes" : `Show changes (${changes.length})`}
          </button>
          {open && (
            <ul className="mt-1 space-y-1 rounded-lg bg-subtle p-3 text-sm">
              {changes.map((c) => (
                <li key={c.label} className="break-words">
                  <span className="font-medium text-ink">{c.label}:</span> <span className="text-ink-muted">{c.from}</span>
                  <span className="text-ink-muted"> &rarr; </span>
                  <span className="text-ink">{c.to}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
};

import { useState } from "react";
import { useDecideMembership } from "../../api/mutations";
import { useOrgMembers } from "../../api/queries";
import { ErrorBox, primaryButton, secondaryButton, Spinner } from "../../components/ui";
import { errorMessage, formatDateTime } from "../../lib/format";
import { actionError } from "../../lib/org-page";

type Filter = "pending" | "approved" | "rejected";
const FILTERS: Filter[] = ["pending", "approved", "rejected"];
const FILTER_LABELS: Record<Filter, string> = { pending: "Waiting", approved: "Approved", rejected: "Declined" };

// Applications for a reviewer (members.review): waiting ones, oldest first, with Approve and Decline. Decided ones can be
// looked at with the filter.
export const ApplicationsTab = ({ orgId }: { orgId: string }) => {
  const [filter, setFilter] = useState<Filter>("pending");
  const list = useOrgMembers(orgId, filter);
  const decide = useDecideMembership(orgId);

  return (
    <div className="space-y-3">
      <div className="inline-flex overflow-hidden rounded-md border border-slate-300 text-sm">
        {FILTERS.map((f) => (
          <button
            key={f}
            type="button"
            className={`px-3 py-1.5 ${filter === f ? "bg-indigo-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`}
            onClick={() => setFilter(f)}
          >
            {FILTER_LABELS[f]}
          </button>
        ))}
      </div>
      {decide.error && <ErrorBox>{actionError(decide.error)}</ErrorBox>}
      {list.isPending ? (
        <Spinner />
      ) : list.error ? (
        <ErrorBox>{errorMessage(list.error)}</ErrorBox>
      ) : list.data.members.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">{filter === "pending" ? "No applications waiting." : "Nothing here."}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {list.data.members.map((m) => {
            const busy = decide.isPending && decide.variables?.userId === m.userId;
            return (
              <li key={m.userId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-900">{m.name}</p>
                  <p className="text-sm text-slate-600">{m.email}</p>
                  <p className="text-xs text-slate-500">
                    {m.appliedAt && `Applied ${formatDateTime(m.appliedAt)}`}
                    {m.decidedAt && ` · decided ${formatDateTime(m.decidedAt)}`}
                  </p>
                </div>
                {m.status === "pending" && (
                  <div className="flex gap-2">
                    <button type="button" className={primaryButton} disabled={busy} onClick={() => decide.mutate({ userId: m.userId, status: "approved" })}>
                      Approve
                    </button>
                    <button
                      type="button"
                      className={secondaryButton}
                      disabled={busy}
                      onClick={() => window.confirm(`Decline ${m.name}'s application?`) && decide.mutate({ userId: m.userId, status: "rejected" })}
                    >
                      Decline
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

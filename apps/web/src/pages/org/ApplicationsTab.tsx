import { useState } from "react";
import { useDecideMembership, useRefundMemberFee } from "../../api/mutations";
import { useOrgMembers } from "../../api/queries";
import type { MemberStatus } from "../../api/types";
import { Badge, ErrorBox, primaryButton, secondaryButton, Segmented, Spinner } from "../../components/ui";
import { errorMessage, formatDateTime } from "../../lib/format";
import { actionError, refundConfirmText } from "../../lib/org-page";

const FILTERS: MemberStatus[] = ["pending", "approved", "rejected", "removed"];
const FILTER_LABELS: Record<MemberStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Declined", removed: "Removed" };

// Applications for a reviewer (members.review): waiting ones, oldest first, with Approve and Decline. Decided and removed ones
// can be looked at with the filter; any row whose last fee can still be refunded has the refund button (Step 12c).
export const ApplicationsTab = ({ orgId }: { orgId: string }) => {
  const [filter, setFilter] = useState<MemberStatus>("pending");
  const list = useOrgMembers(orgId, filter);
  const decide = useDecideMembership(orgId);
  const refund = useRefundMemberFee(orgId);
  const actionFailed = decide.error ?? refund.error;

  return (
    <div className="space-y-3">
      <Segmented options={FILTERS} labels={FILTER_LABELS} value={filter} onChange={setFilter} />
      {actionFailed && <ErrorBox>{actionError(actionFailed)}</ErrorBox>}
      {list.isPending ? (
        <Spinner />
      ) : list.error ? (
        <ErrorBox>{errorMessage(list.error)}</ErrorBox>
      ) : list.data.members.length === 0 ? (
        <p className="py-6 text-center text-sm text-slate-500">{filter === "pending" ? "No applications waiting." : "Nothing here."}</p>
      ) : (
        <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
          {list.data.members.map((m) => {
            const busy = (decide.isPending && decide.variables?.userId === m.userId) || (refund.isPending && refund.variables === m.userId);
            return (
              <li key={m.userId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
                    {m.name}
                    {m.refundRequested && <Badge tone="amber">Fee refund requested</Badge>}
                  </p>
                  <p className="text-sm text-slate-600">{m.email}</p>
                  <p className="text-xs text-slate-500">
                    {m.appliedAt && `Applied ${formatDateTime(m.appliedAt)}`}
                    {m.decidedAt && ` \u00B7 decided ${formatDateTime(m.decidedAt)}`}
                    {m.removedAt && ` \u00B7 removed ${formatDateTime(m.removedAt)}`}
                  </p>
                </div>
                {m.status === "pending" && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      className={primaryButton}
                      disabled={busy}
                      onClick={() => {
                        refund.reset();
                        decide.mutate({ userId: m.userId, status: "approved" });
                      }}
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      className={secondaryButton}
                      disabled={busy}
                      onClick={() => {
                        if (!window.confirm(`Decline ${m.name}'s application?`)) return;
                        refund.reset();
                        decide.mutate({ userId: m.userId, status: "rejected" });
                      }}
                    >
                      Decline
                    </button>
                  </div>
                )}
                {m.canRefundFee && (
                  <button
                    type="button"
                    className={secondaryButton}
                    disabled={busy}
                    onClick={() => {
                      if (!window.confirm(refundConfirmText(m))) return;
                      decide.reset();
                      refund.mutate(m.userId);
                    }}
                  >
                    Refund last fee
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};

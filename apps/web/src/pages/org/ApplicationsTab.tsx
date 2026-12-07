import { Inbox } from "lucide-react";
import { useState } from "react";
import { useDecideMembership } from "../../api/mutations";
import { useOrgMembers } from "../../api/queries";
import type { MemberRow, MemberStatus } from "../../api/types";
import { AskDialog, Badge, Button, Card, EmptyState, ErrorBox, Segmented, Skeleton } from "../../components/ui";
import { errorMessage, formatDateTime } from "../../lib/format";
import { actionError, declineConfirm } from "../../lib/org-page";

const FILTERS: MemberStatus[] = ["pending", "approved", "rejected", "removed"];
const FILTER_LABELS: Record<MemberStatus, string> = { pending: "Waiting", approved: "Approved", rejected: "Declined", removed: "Removed" };

// Applications for a reviewer with members.review: waiting ones, oldest first, with Approve and Decline. Decided and removed
// ones can be looked at with the filter. Officers do not refund fees, because a member refunds their own fee inside its window.
export const ApplicationsTab = ({ orgId }: { orgId: string }) => {
  const [filter, setFilter] = useState<MemberStatus>("pending");
  const [declining, setDeclining] = useState<MemberRow | null>(null);
  const list = useOrgMembers(orgId, filter);
  const decide = useDecideMembership(orgId);
  const text = declining ? declineConfirm(declining.name) : null;

  // The dialog stays open (busy) until the server answers; an error then shows on the page.
  const decline = () => {
    if (!declining) return;
    decide.mutate({ userId: declining.userId, status: "rejected" }, { onSettled: () => setDeclining(null) });
  };

  return (
    <div className="space-y-3">
      <Segmented options={FILTERS} labels={FILTER_LABELS} value={filter} onChange={setFilter} />
      {decide.error && <ErrorBox>{actionError(decide.error)}</ErrorBox>}
      {list.isPending ? (
        <Skeleton lines={4} />
      ) : list.error ? (
        <ErrorBox>{errorMessage(list.error)}</ErrorBox>
      ) : list.data.members.length === 0 ? (
        <Card>
          <EmptyState icon={<Inbox className="h-6 w-6" />} title={filter === "pending" ? "No applications waiting" : "Nothing here"}>
            {filter === "pending" ? "New applications show here for you to approve or decline." : null}
          </EmptyState>
        </Card>
      ) : (
        <Card flush>
          <ul className="divide-y divide-line">
            {list.data.members.map((m) => {
              const busy = decide.isPending && decide.variables?.userId === m.userId;
              return (
                <li key={m.userId} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                      {m.name}
                      {m.refundRequested && <Badge tone="warning">Fee refund requested</Badge>}
                    </p>
                    <p className="break-all text-sm text-ink-muted">{m.email}</p>
                    <p className="text-xs text-ink-muted">
                      {m.appliedAt && `Applied ${formatDateTime(m.appliedAt)}`}
                      {m.decidedAt && ` · decided ${formatDateTime(m.decidedAt)}`}
                      {m.removedAt && ` · removed ${formatDateTime(m.removedAt)}`}
                    </p>
                  </div>
                  {m.status === "pending" && (
                    <div className="flex gap-2">
                      <Button
                        busy={busy && decide.variables?.status === "approved"}
                        busyLabel="Approving..."
                        disabled={busy}
                        onClick={() => decide.mutate({ userId: m.userId, status: "approved" })}
                      >
                        Approve
                      </Button>
                      <Button
                        variant="secondary"
                        disabled={busy}
                        onClick={() => {
                          decide.reset();
                          setDeclining(m);
                        }}
                      >
                        Decline
                      </Button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <AskDialog text={text} busy={decide.isPending} onConfirm={decline} onClose={() => setDeclining(null)} />
    </div>
  );
};

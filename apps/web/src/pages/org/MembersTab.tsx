import { Users } from "lucide-react";
import { useState } from "react";
import { useRemoveMember, useSetMemberRole } from "../../api/mutations";
import { useOrgMembers, useRoles } from "../../api/queries";
import type { MemberRow, Role } from "../../api/types";
import { AskDialog, Badge, Button, Card, EmptyState, ErrorBox, inputClass, Skeleton } from "../../components/ui";
import { errorMessage, formatDateTime } from "../../lib/format";
import { actionError, canRemoveMember, removeConfirm } from "../../lib/org-page";

type Props = { orgId: string; canReview: boolean; isDirector: boolean };

// The approved members. Everyone sees names and roles; a reviewer also sees emails and fee dates and can remove a plain member
// (officers do not refund fees: 12e); the Director can give or take away a custom role (never the Director's own) and remove a
// member who holds one.
export const MembersTab = ({ orgId, canReview, isDirector }: Props) => {
  // A reviewer asks for the approved ones only (their full list also holds applicants); a plain member gets the roster.
  const members = useOrgMembers(orgId, canReview ? "approved" : null);
  const roles = useRoles(orgId, isDirector);
  const setRole = useSetMemberRole(orgId);
  const remove = useRemoveMember(orgId);
  const [removing, setRemoving] = useState<MemberRow | null>(null);

  if (members.isPending || (isDirector && roles.isPending)) return <Skeleton lines={4} />;
  if (members.error) return <ErrorBox>{errorMessage(members.error)}</ErrorBox>;
  const list = members.data.members;
  const actionFailed = setRole.error ?? remove.error;
  // Only one action at a time shows its error: starting one clears the others'.
  const resetAll = () => {
    setRole.reset();
    remove.reset();
  };
  const text = removing ? removeConfirm(removing.name) : null;

  return (
    <div className="space-y-3">
      {actionFailed && <ErrorBox>{actionError(actionFailed)}</ErrorBox>}
      {list.length === 0 ? (
        <Card>
          <EmptyState icon={<Users className="h-6 w-6" />} title="No members yet">
            Approved applicants show here.
          </EmptyState>
        </Card>
      ) : (
        <Card flush>
          <ul className="divide-y divide-line">
            {list.map((m) => (
              <MemberItem
                key={m.userId}
                member={m}
                roles={isDirector ? (roles.data?.roles ?? []) : null}
                busy={(setRole.isPending && setRole.variables?.userId === m.userId) || (remove.isPending && remove.variables === m.userId)}
                canRemove={canRemoveMember(m, { canReview, isDirector })}
                onRole={(roleId) => {
                  resetAll();
                  setRole.mutate({ userId: m.userId, roleId });
                }}
                onRemove={() => {
                  resetAll();
                  setRemoving(m);
                }}
              />
            ))}
          </ul>
        </Card>
      )}
      <AskDialog text={text} busy={remove.isPending} onConfirm={() => removing && remove.mutate(removing.userId, { onSettled: () => setRemoving(null) })} onClose={() => setRemoving(null)} />
    </div>
  );
};

type ItemProps = {
  member: MemberRow;
  roles: Role[] | null;
  busy: boolean;
  canRemove: boolean;
  onRole: (roleId: string | null) => void;
  onRemove: () => void;
};

const MemberItem = ({ member: m, roles, busy, canRemove, onRole, onRemove }: ItemProps) => {
  const isTheDirector = m.roleId === "director";
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
          {m.name}
          {m.roleTitle && <Badge tone="brand">{m.roleTitle}</Badge>}
          {m.refundRequested && <Badge tone="warning">Fee refund requested</Badge>}
        </p>
        {m.email && <p className="break-all text-sm text-ink-muted">{m.email}</p>}
        {m.expiresAt && <p className="text-xs text-ink-muted">Membership paid up until {formatDateTime(m.expiresAt)}</p>}
      </div>
      {roles && !isTheDirector && (
        <select
          className={`${inputClass} w-auto`}
          aria-label={`Role of ${m.name}`}
          value={m.roleId ?? ""}
          disabled={busy}
          onChange={(e) => onRole(e.target.value || null)}
        >
          <option value="">No role</option>
          {roles.map((r) => (
            <option key={r.roleId} value={r.roleId}>
              {r.title}
            </option>
          ))}
        </select>
      )}
      {canRemove && (
        <Button variant="danger" disabled={busy} onClick={onRemove}>
          Remove
        </Button>
      )}
    </li>
  );
};

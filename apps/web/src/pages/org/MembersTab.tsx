import { useRefundMemberFee, useSetMemberRole } from "../../api/mutations";
import { useOrgMembers, useRoles } from "../../api/queries";
import type { MemberRow, Role } from "../../api/types";
import { Badge, ErrorBox, inputClass, secondaryButton, Spinner } from "../../components/ui";
import { errorMessage, formatDateTime } from "../../lib/format";
import { actionError } from "../../lib/org-page";

type Props = { orgId: string; canReview: boolean; isDirector: boolean };

// The approved members. Everyone sees names and roles; a reviewer also sees emails, fee dates and can refund a member's
// last fee; the Director can give or take away a custom role (never the Director's own).
export const MembersTab = ({ orgId, canReview, isDirector }: Props) => {
  // A reviewer asks for the approved ones only (their full list also holds applicants); a plain member gets the roster.
  const members = useOrgMembers(orgId, canReview ? "approved" : null);
  const roles = useRoles(orgId, isDirector);
  const setRole = useSetMemberRole(orgId);
  const refund = useRefundMemberFee(orgId);

  if (members.isPending || (isDirector && roles.isPending)) return <Spinner />;
  if (members.error) return <ErrorBox>{errorMessage(members.error)}</ErrorBox>;
  const list = members.data.members;
  const actionFailed = setRole.error ?? refund.error;

  return (
    <div className="space-y-3">
      {actionFailed && <ErrorBox>{actionError(actionFailed)}</ErrorBox>}
      {list.length === 0 && <p className="py-6 text-center text-sm text-slate-500">No members yet.</p>}
      <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
        {list.map((m) => (
          <MemberItem
            key={m.userId}
            member={m}
            roles={isDirector ? (roles.data?.roles ?? []) : null}
            busy={(setRole.isPending && setRole.variables?.userId === m.userId) || (refund.isPending && refund.variables === m.userId)}
            onRole={(roleId) => {
              refund.reset();
              setRole.mutate({ userId: m.userId, roleId });
            }}
            onRefund={() => {
              if (!window.confirm(`Refund ${m.name}'s last membership fee? Their membership ends when the refund goes through.`)) return;
              setRole.reset();
              refund.mutate(m.userId);
            }}
          />
        ))}
      </ul>
    </div>
  );
};

type ItemProps = { member: MemberRow; roles: Role[] | null; busy: boolean; onRole: (roleId: string | null) => void; onRefund: () => void };

const MemberItem = ({ member: m, roles, busy, onRole, onRefund }: ItemProps) => {
  const isTheDirector = m.roleId === "director";
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-slate-900">
          {m.name}
          {m.roleTitle && <Badge tone="indigo">{m.roleTitle}</Badge>}
          {m.refundRequested && <Badge tone="amber">Fee refund requested</Badge>}
        </p>
        {m.email && <p className="text-sm text-slate-600">{m.email}</p>}
        {m.expiresAt && <p className="text-xs text-slate-500">Membership paid up until {formatDateTime(m.expiresAt)}</p>}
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
      {m.canRefundFee && (
        <button type="button" className={secondaryButton} disabled={busy} onClick={onRefund}>
          Refund last fee
        </button>
      )}
    </li>
  );
};

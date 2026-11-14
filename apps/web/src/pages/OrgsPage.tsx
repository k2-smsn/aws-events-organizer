import { useApply } from "../api/mutations";
import { useMyMemberships, useOrgs } from "../api/queries";
import type { Membership, Org } from "../api/types";
import { Badge, ErrorBox, primaryButton, Spinner } from "../components/ui";
import { errorMessage } from "../lib/format";
import { applyState, membershipFor, windowText } from "../lib/orgs";

const OrgCard = ({ org, membership, nowIso, onApply, applying, error }: { org: Org; membership: Membership | undefined; nowIso: string; onApply: () => void; applying: boolean; error: unknown }) => {
  const state = applyState(org, nowIso);
  const note = windowText(org, state);
  const canApply = state === "open" && (!membership || membership.status === "rejected");

  return (
    <li className="space-y-2 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{org.name}</h2>
        {membership?.status === "approved" && <Badge tone="green">{membership.roleTitle ? `Member \u00B7 ${membership.roleTitle}` : "Member"}</Badge>}
        {membership?.status === "pending" && <Badge tone="amber">Application pending</Badge>}
        {membership?.status === "rejected" && <Badge tone="red">Application declined</Badge>}
      </div>
      {org.description && <p className="whitespace-pre-line text-sm text-slate-700">{org.description}</p>}
      {note && <p className="text-sm text-slate-500">{note}</p>}
      {error !== null && error !== undefined && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {canApply && (
        <button type="button" className={primaryButton} disabled={applying} onClick={onApply}>
          {applying ? "Applying..." : membership?.status === "rejected" ? "Apply again" : "Apply to join"}
        </button>
      )}
    </li>
  );
};

// All organizations, with the caller's membership status and an Apply button while applications are open.
export const OrgsPage = () => {
  const orgs = useOrgs();
  const memberships = useMyMemberships();
  const apply = useApply();

  if (orgs.isPending || memberships.isPending) return <Spinner />;
  if (orgs.error || memberships.error) return <ErrorBox>{errorMessage(orgs.error ?? memberships.error)}</ErrorBox>;

  const nowIso = new Date().toISOString();
  const list = orgs.data.orgs;

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">Organizations</h1>
      {list.length === 0 && <p className="py-10 text-center text-sm text-slate-500">No organizations yet.</p>}
      <ul className="space-y-3">
        {list.map((org) => (
          <OrgCard
            key={org.orgId}
            org={org}
            membership={membershipFor(memberships.data.memberships, org.orgId)}
            nowIso={nowIso}
            onApply={() => apply.mutate(org.orgId)}
            applying={apply.isPending && apply.variables === org.orgId}
            error={apply.variables === org.orgId ? apply.error : null}
          />
        ))}
      </ul>
    </div>
  );
};

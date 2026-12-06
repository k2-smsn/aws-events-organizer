import { Link, useLocation } from "react-router";
import { useMyMemberships, useOrgs } from "../api/queries";
import { MembershipBadges } from "../components/MembershipBadges";
import { OrgLogo } from "../components/OrgLogo";
import { Badge, ErrorBox, Spinner } from "../components/ui";
import { errorMessage } from "../lib/format";
import { applyState, feeText, isInactive, membershipFor, membershipReturnNotice, windowText } from "../lib/orgs";
import { checkoutReturn } from "../lib/tickets";

// All organizations with the caller's standing in each; a card opens the org page (Apply and Pay are there).
// PayMongo sends a student who paid a membership fee back HERE with ?checkout=success or cancelled.
export const OrgsPage = () => {
  const returned = checkoutReturn(useLocation().search);
  const orgs = useOrgs();
  const memberships = useMyMemberships(returned === "success");

  if (orgs.isPending || memberships.isPending) return <Spinner />;
  if (orgs.error || memberships.error) return <ErrorBox>{errorMessage(orgs.error ?? memberships.error)}</ErrorBox>;

  const nowIso = new Date().toISOString();
  const notice = membershipReturnNotice(returned, memberships.data.memberships);

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">Organizations</h1>
      {notice && (
        <div className={`mb-4 rounded-lg border p-4 text-sm ${notice.tone === "success" ? "border-success/40 bg-success/10" : "border-warning/40 bg-warning/10"}`} role="status">
          {notice.text}
        </div>
      )}
      {orgs.data.orgs.length === 0 && <p className="py-10 text-center text-sm text-ink-muted">No organizations yet.</p>}
      <ul className="space-y-3">
        {orgs.data.orgs.map((org) => {
          const fee = feeText(org);
          const note = isInactive(org) ? null : windowText(org, applyState(org, nowIso));
          return (
            <li key={org.orgId}>
              <Link to={`/orgs/${encodeURIComponent(org.orgId)}`} className="flex gap-4 rounded-lg border border-line bg-surface p-4 transition hover:border-brand/40 hover:shadow">
                <OrgLogo org={org} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold">{org.name}</h2>
                    {isInactive(org) && <Badge>Inactive</Badge>}
                    <MembershipBadges membership={membershipFor(memberships.data.memberships, org.orgId)} />
                  </div>
                  {org.description && <p className="line-clamp-2 text-sm text-ink-muted">{org.description}</p>}
                  {fee && <p className="text-sm text-ink-muted">{fee}</p>}
                  {note && <p className="text-sm text-ink-muted">{note}</p>}
                </div>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

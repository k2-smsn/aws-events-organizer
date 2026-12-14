import { ChevronRight, Users } from "lucide-react";
import { Link, useLocation } from "react-router";
import { useMyMemberships, useOrgs } from "../api/queries";
import { MembershipBadges } from "../components/MembershipBadges";
import { OrgLogo } from "../components/OrgLogo";
import { Badge, Card, EmptyState, ErrorBox, Notice, PageHeader, Skeleton } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { errorMessage } from "../lib/format";
import { applyState, feeText, isInactive, membershipFor, membershipReturnNotice, windowText } from "../lib/orgs";
import { checkoutReturn } from "../lib/tickets";

// All organizations with the caller's standing in each; a card opens the org page (Apply and Pay are there).
// PayMongo sends a student who paid a membership fee back HERE with ?checkout=success or cancelled.
export const OrgsPage = () => {
  usePageTitle("Organizations");
  const returned = checkoutReturn(useLocation().search);
  const orgs = useOrgs();
  const memberships = useMyMemberships(returned === "success");
  const header = <PageHeader title="Organizations" subtitle="Join an org to get member prices and members-only events." />;

  if (orgs.isPending || memberships.isPending) {
    return (
      <div>
        {header}
        <Card>
          <Skeleton lines={4} label="Loading organizations..." />
        </Card>
      </div>
    );
  }
  if (orgs.error || memberships.error) return <ErrorBox>{errorMessage(orgs.error ?? memberships.error)}</ErrorBox>;

  const nowIso = new Date().toISOString();
  const notice = membershipReturnNotice(returned, memberships.data.memberships);

  return (
    <div>
      {header}
      {notice && (
        <div className="mb-4">
          <Notice tone={notice.tone}>{notice.text}</Notice>
        </div>
      )}
      {orgs.data.orgs.length === 0 && (
        <Card>
          <EmptyState icon={<Users className="h-6 w-6" aria-hidden="true" />} title="No organizations yet" />
        </Card>
      )}
      <ul className="space-y-3">
        {orgs.data.orgs.map((org) => {
          const fee = feeText(org);
          const note = isInactive(org) ? null : windowText(org, applyState(org, nowIso));
          return (
            <li key={org.orgId}>
              <Link
                to={`/orgs/${encodeURIComponent(org.orgId)}`}
                className="flex items-center gap-4 p-4 rounded-2xl border border-line/80 bg-surface shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-raised"
              >
                <OrgLogo org={org} />
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-semibold text-ink">{org.name}</h2>
                    {isInactive(org) && <Badge>Inactive</Badge>}
                    <MembershipBadges membership={membershipFor(memberships.data.memberships, org.orgId)} />
                  </div>
                  {org.description && <p className="line-clamp-2 text-sm text-ink-muted">{org.description}</p>}
                  {fee && <p className="text-sm text-ink-muted">{fee}</p>}
                  {note && <p className="text-sm text-ink-muted">{note}</p>}
                </div>
                <ChevronRight className="h-5 w-5 shrink-0 text-ink-muted" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
};

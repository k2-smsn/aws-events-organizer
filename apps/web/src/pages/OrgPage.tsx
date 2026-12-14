import { ArrowLeft } from "lucide-react";
import { Link, useParams, useSearchParams } from "react-router";
import { useMyMemberships, useOrgs } from "../api/queries";
import { MembershipBadges } from "../components/MembershipBadges";
import { OrgLogo } from "../components/OrgLogo";
import { Card, EmptyState, ErrorBox, Skeleton, Tabs } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { errorMessage } from "../lib/format";
import { orgTabs, tabOf, TAB_LABELS } from "../lib/org-page";
import { inactiveText, isInactive, membershipFor } from "../lib/orgs";
import { AboutTab } from "./org/AboutTab";
import { ActivityTab } from "./org/ActivityTab";
import { ApplicationsTab } from "./org/ApplicationsTab";
import { EventsTab } from "./org/EventsTab";
import { MembersTab } from "./org/MembersTab";
import { MoneyTab } from "./org/MoneyTab";
import { RolesTab } from "./org/RolesTab";
import { SettingsTab } from "./org/SettingsTab";

// /orgs/:orgId: one org for everyone. The viewer's role in the org decides which tabs show (?tab= in the address).
// There is no single-org read in the API: the org comes from GET /orgs, so an org that list hides (applications not open
// yet) is "not found" here too, the same as in the API.
export const OrgPage = () => {
  const { orgId = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const orgs = useOrgs();
  const memberships = useMyMemberships();
  usePageTitle(orgs.data?.orgs.find((o) => o.orgId === orgId)?.name ?? "Organization");

  if (orgs.isPending || memberships.isPending) return <Skeleton lines={4} />;
  if (orgs.error || memberships.error) return <ErrorBox>{errorMessage(orgs.error ?? memberships.error)}</ErrorBox>;

  const org = orgs.data.orgs.find((o) => o.orgId === orgId);
  if (!org) {
    return (
      <Card>
        <EmptyState
          title="Organization not found"
          action={
            <Link to="/orgs" className="text-sm font-medium text-brand hover:underline">
              All organizations
            </Link>
          }
        >
          It does not exist or is not open yet.
        </EmptyState>
      </Card>
    );
  }

  const membership = membershipFor(memberships.data.memberships, org.orgId);
  const tabs = orgTabs(membership);
  const tab = tabOf(params.get("tab"), tabs);
  const permissions = membership?.status === "approved" ? membership.permissions : [];

  return (
    <div className="space-y-4">
      <Link to="/orgs" className="inline-flex items-center gap-1 text-sm font-medium text-brand hover:underline">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        All organizations
      </Link>
      <div className="flex items-center gap-4">
        <OrgLogo org={org} size="h-16 w-16" />
        <div className="min-w-0 space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-ink">{org.name}</h1>
          <MembershipBadges membership={membership} />
        </div>
      </div>
      {isInactive(org) && (
        <div className="rounded-lg border border-line bg-subtle p-4 text-sm text-ink-muted" role="status">
          {inactiveText(org)}
        </div>
      )}
      <Tabs tabs={tabs} labels={TAB_LABELS} active={tab} onChange={(t) => setParams(t === "about" ? {} : { tab: t }, { replace: true })} />
      {tab === "about" && <AboutTab org={org} membership={membership} />}
      {tab === "events" && <EventsTab orgId={org.orgId} />}
      {tab === "members" && (
        <MembersTab orgId={org.orgId} canReview={permissions.includes("members.review")} isDirector={membership?.isDirector === true} />
      )}
      {tab === "applications" && <ApplicationsTab orgId={org.orgId} />}
      {tab === "activity" && <ActivityTab orgId={org.orgId} />}
      {tab === "money" && <MoneyTab orgId={org.orgId} />}
      {tab === "settings" && <SettingsTab org={org} />}
      {tab === "roles" && <RolesTab orgId={org.orgId} />}
    </div>
  );
};

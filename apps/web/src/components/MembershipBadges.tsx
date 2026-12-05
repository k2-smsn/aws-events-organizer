import type { Membership } from "../api/types";
import { notActive, notActiveBadge } from "../lib/orgs";
import { Badge } from "./ui";

// The caller's standing in one org, as badges (nothing for a visitor).
export const MembershipBadges = ({ membership }: { membership: Membership | undefined }) => {
  if (!membership) return null;
  if (membership.status === "pending") return <Badge tone="amber">Application pending</Badge>;
  if (membership.status === "rejected") return <Badge tone="red">Application declined</Badge>;
  if (membership.status === "removed") return <Badge tone="red">Removed from org</Badge>;
  if (notActive(membership)) return <Badge tone="amber">{notActiveBadge(membership)}</Badge>;
  return <Badge tone="green">{membership.roleTitle ? `Member \u00B7 ${membership.roleTitle}` : "Member"}</Badge>;
};

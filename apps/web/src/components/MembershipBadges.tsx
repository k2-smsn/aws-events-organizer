import type { Membership } from "../api/types";
import { notActive, notActiveBadge } from "../lib/orgs";
import { Badge } from "./ui";

// The caller's standing in one org, as badges (nothing for a visitor).
export const MembershipBadges = ({ membership }: { membership: Membership | undefined }) => {
  if (!membership) return null;
  if (membership.status === "pending") return <Badge tone="warning">Application pending</Badge>;
  if (membership.status === "rejected") return <Badge tone="danger">Application declined</Badge>;
  if (membership.status === "removed") return <Badge tone="danger">Removed from org</Badge>;
  if (notActive(membership)) return <Badge tone="warning">{notActiveBadge(membership)}</Badge>;
  return <Badge tone="success">{membership.roleTitle ? `Member \u00B7 ${membership.roleTitle}` : "Member"}</Badge>;
};

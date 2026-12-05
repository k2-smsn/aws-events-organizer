import type { Membership } from "../api/types";
import { feeDue } from "../lib/orgs";
import { Badge } from "./ui";

// The caller's standing in one org, as badges (nothing for a visitor).
export const MembershipBadges = ({ membership }: { membership: Membership | undefined }) => {
  if (!membership) return null;
  if (membership.status === "pending") return <Badge tone="amber">Application pending</Badge>;
  if (membership.status === "rejected") return <Badge tone="red">Application declined</Badge>;
  if (feeDue(membership)) return <Badge tone="amber">Membership fee due</Badge>;
  return <Badge tone="green">{membership.roleTitle ? `Member \u00B7 ${membership.roleTitle}` : "Member"}</Badge>;
};

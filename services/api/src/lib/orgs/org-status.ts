// No imports on purpose: the membership rule (lib/membership.ts) and the permission check use this file without pulling in
// any other code.

// An org is active when it is created. Only the global admin deactivates it, with set-org-status, and reactivates it. While
// it is inactive it is frozen. Officers can still read members, events and the activity log, and check tickets in at the
// door, but every other officer change answers 409 with this text. Nobody counts as an active member, so there are no member
// prices, and students who are not in it no longer see it.
// Example: the admin deactivates Chess Club. Ben, an officer, can still open the Members tab, but approving Ana's
// application answers 409, This org is inactive.
export const ORG_INACTIVE_ERROR = "This org is inactive";

// Only the exact value "inactive" freezes an org (every org gets status "active" at creation).
export const isOrgInactive = (org: Record<string, unknown> | null | undefined): boolean => org?.status === "inactive";

// The reason shown to the ticket holders of the events the deactivation recalls.
// Example: Chess Club with the reason The org has closed gives: Chess Club was deactivated: The org has closed.
export const deactivationRecallReason = (orgName: string, reason: string): string => `${orgName} was deactivated: ${reason}`;

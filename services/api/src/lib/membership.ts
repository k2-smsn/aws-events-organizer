// An approved membership counts only if it has no expiry date or the expiry is in the future (checked at
// request time, no cleanup job). The expiresAt field arrives with membership fees in Step 8; until then
// every approved member counts.
export const isActiveMember = (member: { status?: unknown; expiresAt?: unknown } | null | undefined, now: string): boolean =>
  !!member && member.status === "approved" && (!member.expiresAt || (member.expiresAt as string) > now);

// The org ids where a list of membership items counts as a member.
export const activeOrgIds = (members: readonly Record<string, unknown>[], now: string): Set<string> =>
  new Set(members.filter((m) => isActiveMember(m, now)).map((m) => m.orgId as string));
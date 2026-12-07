// No imports on purpose (org-status.ts has none either): the event list and view handlers use this file without pulling in the
// fee and payment rules.
import { isOrgInactive } from "../orgs/org-status";

type Item = Record<string, unknown>;

// Membership terms (12a). An org runs ONE term at a time: termId names it and membershipExpiresAt is when it ends. An org with
// no end date has no terms: its approved members simply stay members. The fee is optional and may differ from one term to the
// next. A member stores the term they JOINED (joinedTermId: set by the approval, by Renew in a free term, or by paying) and the
// term they PAID for (paidTermId). Whether a member counts is decided from the org's settings as they are NOW, at request time
// (no cleanup job), so a change of fee or end date applies to every member at once. An approved member is active while the term
// runs, if they joined it, and, when it has a fee, paid for it. Nobody is carried into the next term: each member rejoins it
// (Renew, or pay). So an org that starts charging makes its members pay, and one that stops charging makes everyone who joined
// this term active.
//   Example: Debate Society is free, its term ends 31 May. On 1 June Ana is no longer active and gets a "membership ended" note.
//   On 10 June the officers open the next term; Ana clicks Renew and is active again.

// The org's membership fee in centavos, or 0 when there is none (free).
export const feeOf = (org: Item): number => (typeof org.membershipFeeCents === "number" ? org.membershipFeeCents : 0);

// Did this member pay for the org's current term? (Ended or not: see isActiveMember for "and it is still running".)
export const paidCurrentTerm = (member: Item, org: Item): boolean => typeof org.termId === "string" && member.paidTermId === org.termId;

// Is the member paid up for the current term? Paid for it, and no refund of that fee asked for (12e: a refund ends the paid
// membership at once, not only when PayMongo accepts it, so member prices stop the moment it is asked).
export const feePaid = (member: Item, org: Item): boolean => paidCurrentTerm(member, org) && !member.refundRequestedAt;

// Did this member join the org's current term? (Ended or not.)
export const joinedCurrentTerm = (member: Item, org: Item): boolean => typeof org.termId === "string" && member.joinedTermId === org.termId;

// Until when this member is paid up: the current term's end if they paid for it, else null (unpaid, or a free org).
export const paidUntil = (member: Item, org: Item | undefined): string | null =>
  org && feeOf(org) > 0 && feePaid(member, org) ? ((org.membershipExpiresAt as string | undefined) ?? null) : null;

// The org's term is running: it has no end date, or the end is still ahead.
export const termRunning = (org: Item, now: string): boolean => {
  const endsAt = org.membershipExpiresAt;
  return typeof endsAt !== "string" || endsAt > now;
};

export const isActiveMember = (member: Item | null | undefined, org: Item | null | undefined, now: string): boolean => {
  // An inactive org (12d) has no active members: no member prices, no member-only events.
  if (!member || !org || member.status !== "approved" || isOrgInactive(org) || !termRunning(org, now)) return false;
  if (typeof org.membershipExpiresAt !== "string") return true; // no terms at all
  return joinedCurrentTerm(member, org) && (feeOf(org) <= 0 || feePaid(member, org));
};

// The term a member joins when an officer approves them now: the running term, if there is one (none when the org has no end
// date, or its term has ended and the next one is not open yet: the member then renews once it opens).
export const termToJoin = (org: Item, now: string): string | undefined =>
  typeof org.termId === "string" && typeof org.membershipExpiresAt === "string" && termRunning(org, now) ? org.termId : undefined;

// May this member click Renew now? Renew is for a FREE term only (in a term with a fee, paying joins it). Either null (yes) or
// why not, with the status the API answers.
export const renewRefusal = (member: Item | undefined, org: Item | undefined, now: string): { status: 404 | 409; error: string } | null => {
  if (!member) return { status: 404, error: "You are not a member of this org" };
  if (!org || org.status !== "active") return { status: 404, error: "Org not found" };
  if (member.status !== "approved") return { status: 409, error: "Your application has not been approved yet" };
  if (feeOf(org) > 0) return { status: 409, error: "This term has a membership fee: pay it to renew" };
  if (termToJoin(org, now) === undefined) return { status: 409, error: "There is no open term to renew. Ask the officers to set the new end date" };
  if (joinedCurrentTerm(member, org)) return { status: 409, error: "You are already a member of the current term" };
  return null;
};

// The org ids where a list of membership items counts as a member, given each org's META item (orgId -> item). A membership
// whose org is missing from the map does not count.
export const activeOrgIds = (members: readonly Item[], orgs: ReadonlyMap<string, Item>, now: string): Set<string> =>
  new Set(members.filter((m) => isActiveMember(m, orgs.get(m.orgId as string), now)).map((m) => m.orgId as string));

// The org attributes the rule above reads, for a projected read of an org's META item.
// status is in it: an inactive org has no active members.
export const TERM_PROJECTION = {
  ProjectionExpression: "orgId, #fee, #term, #ends, #status",
  ExpressionAttributeNames: { "#fee": "membershipFeeCents", "#term": "termId", "#ends": "membershipExpiresAt", "#status": "status" },
};

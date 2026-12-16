import { getCaller, type ApiEvent } from "../lib/core/auth";
import { TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { MEMBER_PREFIX, ROLE_PREFIX, orgPk } from "../lib/core/keys";
import { queryAll } from "../lib/core/query-pages";
import { paidUntil } from "../lib/membership/membership";
import { getOrgAccess } from "../lib/orgs/org-access";
import { DIRECTOR_ROLE_ID, DIRECTOR_ROLE_TITLE } from "../lib/orgs/permissions";

const STATUSES = ["pending", "approved", "rejected", "removed"];

// Lists an org's members.
// Any approved member sees the roster: approved members only, with name and role, no emails.
// Someone with members.review, which the Director always has, also sees applicants and rejected or removed people, emails
// and decision dates, and may filter with the status parameter.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  const access = await getOrgAccess(orgId, callerId);
  if (!access || !access.approved) return json(403, { error: "Forbidden" });
  const canReview = access.permissions.includes("members.review");

  const status = event.queryStringParameters?.status;
  if (status !== undefined && !STATUSES.includes(status)) {
    return json(400, { error: "status must be pending, approved, rejected or removed" });
  }
  // Plain members may only ask for the approved roster.
  if (!canReview && status !== undefined && status !== "approved") {
    return json(403, { error: "Forbidden" });
  }

  // The whole partition of the org is read, members and roles together, so the role titles come with the same query.
  // A consistent read shows an application that was just decided.
  const items = (await queryAll({
    TableName: TABLE,
    KeyConditionExpression: "PK = :pk",
    ExpressionAttributeValues: { ":pk": orgPk(orgId) },
    ConsistentRead: true,
  })) as Record<string, any>[];

  // Role titles by roleId. The Director is built in, so it has no role item.
  const titles = new Map<string, string>([[DIRECTOR_ROLE_ID, DIRECTOR_ROLE_TITLE]]);
  for (const i of items) {
    if (String(i.SK).startsWith(ROLE_PREFIX)) titles.set(i.roleId, i.title);
  }

  const members = items.filter((i) => String(i.SK).startsWith(MEMBER_PREFIX));
  const org = items.find((i) => i.SK === "META");
  const roleTitle = (m: Record<string, any>) => (m.roleId ? (titles.get(m.roleId) ?? null) : null);

  if (!canReview) {
    const roster = members
      .filter((m) => m.status === "approved")
      .sort((a, b) => String(a.name).toLowerCase().localeCompare(String(b.name).toLowerCase()))
      .map((m) => ({ userId: m.userId, name: m.name, roleId: m.roleId ?? null, roleTitle: roleTitle(m) }));
    return json(200, { members: roster });
  }

  // Reviewers' view: oldest application first.
  const full = members
    .filter((m) => !status || m.status === status)
    .sort((a, b) => String(a.appliedAt).localeCompare(String(b.appliedAt)))
    .map((m) => ({
      userId: m.userId,
      name: m.name,
      email: m.email,
      status: m.status,
      roleId: m.roleId ?? null,
      roleTitle: roleTitle(m),
      appliedAt: m.appliedAt,
      decidedAt: m.decidedAt ?? null,
      removedAt: m.removedAt ?? null,
      // The membership fee: paid until the current term's end if they paid for it and did not take it back, else null, and
      // whether a refund of the last fee was asked for and is not finished yet. Officers do not refund fees.
      expiresAt: paidUntil(m, org),
      refundRequested: Boolean(m.refundRequestedAt),
    }));
  return json(200, { members: full });
};
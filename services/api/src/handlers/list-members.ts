import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { MEMBER_PREFIX, ROLE_PREFIX, orgPk } from "../lib/core/keys";
import { paidUntil } from "../lib/membership/membership";
import { getOrgAccess } from "../lib/orgs/org-access";
import { DIRECTOR_ROLE_ID, DIRECTOR_ROLE_TITLE } from "../lib/orgs/permissions";

const STATUSES = ["pending", "approved", "rejected", "removed"];

// Lists an org's members.
//  - Any approved member sees the roster: approved members only, with name and role (no emails).
//  - Someone with members.review (the Director has every permission) also sees applicants and
//    rejected or removed people (12c), emails and decision dates, and may filter with ?status=.
export const handler = async (event: ApiEvent) => {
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

  // Read the org's whole partition (members, roles and a few other small items) so role titles
  // come back in the same Query. One Query returns at most 1 MB; if there is more,
  // LastEvaluatedKey is set and we continue from there.
  // ConsistentRead makes a just-decided application show up right away.
  const items: Record<string, any>[] = [];
  let startKey: Record<string, any> | undefined;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk",
        ExpressionAttributeValues: { ":pk": orgPk(orgId) },
        ExclusiveStartKey: startKey,
        ConsistentRead: true,
      })
    );
    items.push(...(page.Items ?? []));
    startKey = page.LastEvaluatedKey;
  } while (startKey);

  // roleId -> title. The Director is built in, so it has no role item.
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
      // The membership fee: paid up until (the current term's end if they paid for it and did not take it back, else null), and
      // whether a refund of the last fee was asked for and is not finished yet (officers do not refund fees: 12e).
      expiresAt: paidUntil(m, org),
      refundRequested: Boolean(m.refundRequestedAt),
    }));
  return json(200, { members: full });
};
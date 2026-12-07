import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { MEMBER_PREFIX, orgMetaKey, roleKey, userPk } from "../lib/core/keys";
import { canPayMembership } from "../lib/membership/membership-fee";
import { feeOf, isActiveMember, paidUntil, renewRefusal } from "../lib/membership/membership";
import { isOrgInactive } from "../lib/orgs/org-status";
import { DIRECTOR_ROLE_ID, DIRECTOR_ROLE_TITLE, resolvePermissions } from "../lib/orgs/permissions";

// Lists the caller's own memberships (any status) with org name, role and permissions.
// Display data for the UI. The real permission check on each request is requireOrgAccess.
export const handler = async (event: ApiEvent) => {
  // Taken from the verified token, so a caller can only see their own memberships.
  const { userId } = getCaller(event);

  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: "GSI1",
      // begins_with keeps tickets (added later in the same partition) out of this list.
      KeyConditionExpression: "GSI1PK = :pk AND begins_with(GSI1SK, :prefix)",
      ExpressionAttributeValues: {
        ":pk": userPk(userId),
        ":prefix": MEMBER_PREFIX,
      },
    })
  );

  const now = new Date().toISOString();

  // One student belongs to a handful of orgs, so one query page and parallel reads are enough.
  const memberships = await Promise.all(
    (result.Items ?? []).map(async (m) => {
      // Pending, rejected or removed members have no role or permissions, whatever roleId says.
      const roleId: string | null = m.status === "approved" ? (m.roleId ?? null) : null;

      const [org, role] = await Promise.all([
        ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(m.orgId) })),
        // The Director is built in (no role item); everyone else with a roleId has a role item.
        roleId && roleId !== DIRECTOR_ROLE_ID
          ? ddb.send(
              new GetCommand({
                TableName: TABLE,
                Key: roleKey(m.orgId, roleId),
                ConsistentRead: true, // permissions should reflect role edits immediately
              })
            )
          : Promise.resolve(null),
      ]);

      // The Director is built in, so it has no role item; a custom role's title comes from its item.
      let roleTitle: string | null = null;
      if (roleId === DIRECTOR_ROLE_ID) roleTitle = DIRECTOR_ROLE_TITLE;
      else if (roleId) roleTitle = role?.Item?.title ?? null;
      const permissions = resolvePermissions(roleId, role?.Item?.permissions);

      return {
        orgId: m.orgId as string,
        orgName: (org.Item?.name as string | undefined) ?? null,
        status: m.status as string,
        // false while the admin has deactivated the org (12d): the page shows it read-only, with a banner.
        orgActive: !isOrgInactive(org.Item),
        appliedAt: m.appliedAt as string,
        decidedAt: (m.decidedAt as string | undefined) ?? null,
        roleId,
        roleTitle,
        isDirector: roleId === DIRECTOR_ROLE_ID,
        permissions,
        // The membership fee: until when this member is paid up (the current term's end if they paid for it, else null),
        // whether they count as a member right now, what the org charges and until when, and whether the pay button should show.
        expiresAt: paidUntil(m, org.Item),
        active: isActiveMember(m, org.Item, now),
        feeCents: feeOf(org.Item ?? {}) || null,
        termEndsAt: (org.Item?.membershipExpiresAt as string | undefined) ?? null,
        canPay: canPayMembership(m, org.Item, now),
        // A free term the member has not joined yet: the Renew button.
        canRenew: renewRefusal(m, org.Item, now) === null,
      };
    })
  );

  // Alphabetical by org name for a stable list in the UI.
  memberships.sort((a, b) => (a.orgName ?? "").localeCompare(b.orgName ?? ""));

  return json(200, { memberships });
};
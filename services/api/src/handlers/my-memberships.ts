import { GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { DIRECTOR_ROLE_ID, PERMISSIONS, isPermission, type Permission } from "../lib/permissions";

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
        ":pk": `USER#${userId}`,
        ":prefix": "MEMBER#",
      },
    })
  );

  // One student belongs to a handful of orgs, so one query page and parallel reads are enough.
  const memberships = await Promise.all(
    (result.Items ?? []).map(async (m) => {
      // Pending or rejected members have no role or permissions, whatever roleId says.
      const roleId: string | null = m.status === "approved" ? (m.roleId ?? null) : null;

      const [org, role] = await Promise.all([
        ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `ORG#${m.orgId}`, SK: "META" } })),
        // The Director is built in (no role item); everyone else with a roleId has a role item.
        roleId && roleId !== DIRECTOR_ROLE_ID
          ? ddb.send(
              new GetCommand({
                TableName: TABLE,
                Key: { PK: `ORG#${m.orgId}`, SK: `ROLE#${roleId}` },
                ConsistentRead: true, // permissions should reflect role edits immediately
              })
            )
          : Promise.resolve(null),
      ]);

      let roleTitle: string | null = null;
      let permissions: Permission[] = [];
      if (roleId === DIRECTOR_ROLE_ID) {
        roleTitle = "Director";
        permissions = [...PERMISSIONS];
      } else if (roleId) {
        // A missing role item (deleted role) or unknown permission strings grant nothing.
        roleTitle = role?.Item?.title ?? null;
        const stored = role?.Item?.permissions;
        permissions = Array.isArray(stored) ? stored.filter(isPermission) : [];
      }

      return {
        orgId: m.orgId as string,
        orgName: (org.Item?.name as string | undefined) ?? null,
        status: m.status as string,
        appliedAt: m.appliedAt as string,
        decidedAt: (m.decidedAt as string | undefined) ?? null,
        roleId,
        roleTitle,
        isDirector: roleId === DIRECTOR_ROLE_ID,
        permissions,
      };
    })
  );

  // Alphabetical by org name for a stable list in the UI.
  memberships.sort((a, b) => (a.orgName ?? "").localeCompare(b.orgName ?? ""));

  return json(200, { memberships });
};
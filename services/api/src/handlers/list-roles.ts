import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { ROLE_PREFIX, orgPk } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { PERMISSIONS, PERMISSION_INFO } from "../lib/orgs/permissions";

// Director's role-management page: the org's custom roles plus the fixed permission list
// (with labels) so the page can render the checkboxes without hardcoding them.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  const access = await requireOrgAccess(orgId, callerId, "director", { whileInactive: true }); // a read: allowed while inactive
  if (!access.ok) return access.response;

  // "ROLE#" (with the #) matches role items but not the ROLETITLE# guard items.
  // An org has a handful of roles, far below the 1 MB page limit, so one Query is enough.
  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
      ExpressionAttributeValues: { ":pk": orgPk(orgId), ":prefix": ROLE_PREFIX },
      ConsistentRead: true,
    })
  );

  const roles = (result.Items ?? [])
    .map((r) => ({
      roleId: r.roleId,
      title: r.title,
      permissions: r.permissions,
      createdAt: r.createdAt,
      updatedAt: r.updatedAt,
    }))
    .sort((a, b) => String(a.title).toLowerCase().localeCompare(String(b.title).toLowerCase()));

  const availablePermissions = PERMISSIONS.map((id) => ({ id, ...PERMISSION_INFO[id] }));

  return json(200, { roles, availablePermissions });
};
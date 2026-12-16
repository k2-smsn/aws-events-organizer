import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, logValue, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE, isTransactionCanceled } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { MEMBER_PREFIX, orgPk, roleKey, titleKey } from "../lib/core/keys";
import { queryAll } from "../lib/core/query-pages";
import { requireOrgAccess } from "../lib/orgs/org-access";

// Director deletes a custom role, but only if no member currently holds it.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, roleId } = event.pathParameters ?? {};
  if (!orgId || !roleId) return json(400, { error: "orgId and roleId are required" });

  const access = await requireOrgAccess(orgId, callerId, "director");
  if (!access.ok) return access.response;

  const role = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: roleKey(orgId, roleId), ConsistentRead: true })
  );
  if (!role.Item) return json(404, { error: "Role not found" });

  // Count the members holding this role (all MEMBER# items, paginated, checked in code).
  const members = await queryAll({
    TableName: TABLE,
    KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
    ExpressionAttributeValues: { ":pk": orgPk(orgId), ":prefix": MEMBER_PREFIX },
    ConsistentRead: true,
  });
  const holders = members.filter((m) => m.roleId === roleId).length;

  if (holders > 0) {
    return json(409, { error: "Role is still assigned to members; demote them first", memberCount: holders });
  }

  // Delete the role and release its title in one transaction.
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Delete: {
              TableName: TABLE,
              Key: roleKey(orgId, roleId),
              ConditionExpression: "attribute_exists(PK)", // fails if it was deleted meanwhile
            },
          },
          { Delete: { TableName: TABLE, Key: titleKey(orgId, role.Item.title) } },
          logItem({
            orgId,
            action: "role.deleted",
            actor: orgActor(callerId, access.access),
            now: new Date().toISOString(),
            target: { roleId, name: role.Item.title as string },
            details: { permissions: logValue(role.Item.permissions) },
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(404, { error: "Role not found" });
    throw err;
  }

  return json(200, { roleId, deleted: true });
};
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE, isConditionFailed } from "../lib/db";
import { json } from "../lib/http";
import { requireOrgAccess } from "../lib/org-access";
import { DIRECTOR_ROLE_ID } from "../lib/permissions";
import { DIRECTOR_LOCKED_MESSAGE } from "../lib/roles";

// Director demotes a member: their role is removed and they stay an approved member.
export const handler = async (event: ApiEvent) => {
  const { userId: callerId } = getCaller(event);
  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const access = await requireOrgAccess(orgId, callerId, "director");
  if (!access.ok) return access.response;

  const member = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: { PK: `ORG#${orgId}`, SK: `MEMBER#${userId}` }, ConsistentRead: true })
  );
  if (!member.Item) return json(404, { error: "Member not found" });
  if (member.Item.roleId === DIRECTOR_ROLE_ID) return json(400, { error: DIRECTOR_LOCKED_MESSAGE });
  if (!member.Item.roleId) return json(409, { error: "Member has no role" });

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `ORG#${orgId}`, SK: `MEMBER#${userId}` },
        UpdateExpression: "REMOVE roleId",
        // Only remove the role we just read; fails if it changed in the meantime.
        ConditionExpression: "roleId = :current",
        ExpressionAttributeValues: { ":current": member.Item.roleId },
      })
    );
  } catch (err) {
    if (isConditionFailed(err)) return json(409, { error: "The member changed while updating; please try again" });
    throw err;
  }

  return json(200, { orgId, userId, roleId: null });
};
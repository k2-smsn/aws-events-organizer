import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE, isConditionFailed } from "../lib/db";
import { json } from "../lib/http";
import { requireOrgAccess } from "../lib/org-access";
import { DIRECTOR_ROLE_ID } from "../lib/permissions";
import { DIRECTOR_LOCKED_MESSAGE, roleKey } from "../lib/roles";
import { parseBody } from "../lib/validate";

const bodySchema = z.object({ roleId: z.string().min(1) });

// Director promotes an approved member to one of the org's custom roles.
// A member holds at most one role, so this also replaces whatever role they had.
export const handler = async (event: ApiEvent) => {
  const { userId: callerId } = getCaller(event);
  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const access = await requireOrgAccess(orgId, callerId, "director");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { roleId } = parsed.data;

  // The Director is assigned by an admin, never through this endpoint.
  if (roleId === DIRECTOR_ROLE_ID) return json(400, { error: "The Director is assigned by an admin" });

  // The target must be an approved member, and must not be the Director (that includes the caller).
  const member = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: { PK: `ORG#${orgId}`, SK: `MEMBER#${userId}` }, ConsistentRead: true })
  );
  if (!member.Item) return json(404, { error: "Member not found" });
  if (member.Item.roleId === DIRECTOR_ROLE_ID) return json(400, { error: DIRECTOR_LOCKED_MESSAGE });
  if (member.Item.status !== "approved") return json(409, { error: "Only approved members can hold a role" });

  const role = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: roleKey(orgId, roleId), ConsistentRead: true })
  );
  if (!role.Item) return json(404, { error: "Role not found" });

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `ORG#${orgId}`, SK: `MEMBER#${userId}` },
        UpdateExpression: "SET roleId = :roleId",
        // Re-check at write time: still an approved member and still not the Director
        // (an admin could have reassigned the Director since we read). "status" is aliased as #s.
        ConditionExpression:
          "attribute_exists(PK) AND #s = :approved AND (attribute_not_exists(roleId) OR roleId <> :director)",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":roleId": roleId, ":approved": "approved", ":director": DIRECTOR_ROLE_ID },
      })
    );
  } catch (err) {
    if (isConditionFailed(err)) return json(409, { error: "The member changed while updating; please try again" });
    throw err;
  }

  return json(200, { orgId, userId, roleId, roleTitle: role.Item.title });
};
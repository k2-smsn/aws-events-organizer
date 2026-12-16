import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE, isTransactionCanceled } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { memberKey, roleKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { DIRECTOR_LOCKED_MESSAGE, DIRECTOR_ROLE_ID } from "../lib/orgs/permissions";
import { parseBody } from "../lib/core/validate";

const bodySchema = z.object({ roleId: z.string().min(1).max(64, "is too long") });

// Director promotes an approved member to one of the org's custom roles.
// A member holds at most one role, so this also replaces whatever role they had.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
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
    new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })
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
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: TABLE,
              Key: memberKey(orgId, userId),
              UpdateExpression: "SET roleId = :roleId",
              // Checked again at write time: still an approved member and still not the Director, because an admin could have
              // reassigned the Director since the read. status is aliased as #s.
              ConditionExpression:
                "attribute_exists(PK) AND #s = :approved AND (attribute_not_exists(roleId) OR roleId <> :director)",
              ExpressionAttributeNames: { "#s": "status" },
              ExpressionAttributeValues: { ":roleId": roleId, ":approved": "approved", ":director": DIRECTOR_ROLE_ID },
            },
          },
          // The activity log: who gave whom which role (and what they held before).
          logItem({
            orgId,
            action: "member.role_set",
            actor: orgActor(callerId, access.access),
            now: new Date().toISOString(),
            target: { userId, ...(typeof member.Item.name === "string" && { name: member.Item.name }) },
            changes: [{ field: "roleId", from: (member.Item.roleId as string | undefined) ?? null, to: roleId }],
            details: { roleTitle: role.Item.title as string },
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: "The member changed while updating; please try again" });
    throw err;
  }

  return json(200, { orgId, userId, roleId, roleTitle: role.Item.title });
};
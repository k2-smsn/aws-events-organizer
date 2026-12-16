import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE, isTransactionCanceled } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { memberKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { DIRECTOR_LOCKED_MESSAGE, DIRECTOR_ROLE_ID } from "../lib/orgs/permissions";

// Director demotes a member: their role is removed and they stay an approved member.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const access = await requireOrgAccess(orgId, callerId, "director");
  if (!access.ok) return access.response;

  const member = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })
  );
  if (!member.Item) return json(404, { error: "Member not found" });
  if (member.Item.roleId === DIRECTOR_ROLE_ID) return json(400, { error: DIRECTOR_LOCKED_MESSAGE });
  if (!member.Item.roleId) return json(409, { error: "Member has no role" });

  try {
    const m = member.Item;
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Update: {
              TableName: TABLE,
              Key: memberKey(orgId, userId),
              UpdateExpression: "REMOVE roleId",
              // Only removes the role that was just read. Fails if it changed in the meantime.
              ConditionExpression: "roleId = :current",
              ExpressionAttributeValues: { ":current": m.roleId },
            },
          },
          // The activity log: who took which role from whom.
          logItem({
            orgId,
            action: "member.role_removed",
            actor: orgActor(callerId, access.access),
            now: new Date().toISOString(),
            target: { userId, ...(typeof m.name === "string" && { name: m.name }) },
            changes: [{ field: "roleId", from: m.roleId as string, to: null }],
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: "The member changed while updating; please try again" });
    throw err;
  }

  return json(200, { orgId, userId, roleId: null });
};
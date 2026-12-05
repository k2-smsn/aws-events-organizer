import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, orgActor } from "../lib/activity-log";
import { getCaller, type ApiEvent } from "../lib/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { memberKey } from "../lib/keys";
import { REMOVE_ITEM, removeMemberItems } from "../lib/membership-items";
import { readOrgName } from "../lib/org-name";
import { requireOrgAccess } from "../lib/org-access";
import { DIRECTOR_ROLE_ID } from "../lib/permissions";

// DELETE /orgs/{orgId}/members/{userId} (12c): an officer removes an approved member.
//   - members.review removes a plain member; a member who holds a custom role only the Director; the Director never.
//   - The item stays as the record: status removed, removedAt, removedBy; the role is taken away. The student may apply again.
//   - No automatic refund (the officer's refund button does that), tickets are kept.
//   - The student's note and the activity log entry are written in the same transaction as the removal.
// The global admin group gets no access here.
export const handler = async (event: ApiEvent) => {
  const { userId: callerId } = getCaller(event);
  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const access = await requireOrgAccess(orgId, callerId, "members.review");
  if (!access.ok) return access.response;

  // The member (consistent: the write re-checks the role read here) and the org's name for the note (best effort).
  const [found, orgName] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })),
    readOrgName(orgId),
  ]);
  const member = found.Item;
  if (!member) return json(404, { error: "Member not found" });
  if (member.roleId === DIRECTOR_ROLE_ID) return json(409, { error: "The Director cannot be removed" });
  if (member.status !== "approved") return json(409, { error: "Only approved members can be removed" });
  const roleId = typeof member.roleId === "string" ? member.roleId : null;
  if (roleId && !access.access.isDirector) return json(403, { error: "Only the Director can remove a member who holds a role" });

  const now = new Date().toISOString();
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          ...removeMemberItems({ orgId, userId, roleId, by: callerId, now, ...(orgName && { orgName }) }),
          logItem({
            orgId,
            action: "member.removed",
            actor: orgActor(callerId, access.access),
            now,
            target: { userId, ...(typeof member.name === "string" && { name: member.name }) },
            ...(roleId && { details: { roleId } }),
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err) && cancellationCodes(err)[REMOVE_ITEM.member] === "ConditionalCheckFailed") {
      return json(409, { error: "The member changed while removing; please reload" });
    }
    throw err;
  }

  return json(200, { orgId, userId, status: "removed" });
};

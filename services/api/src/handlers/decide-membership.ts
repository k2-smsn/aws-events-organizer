import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { getCaller, type ApiEvent } from "../lib/auth";
import { cancellationCodes, ddb, TABLE, isTransactionCanceled } from "../lib/db";
import { json } from "../lib/http";
import { orgMetaKey } from "../lib/keys";
import { approvalExpiresAt } from "../lib/membership-fee";
import { DECIDE_ITEM, decideMembershipItems } from "../lib/membership-items";
import { readOrgName } from "../lib/org-name";
import { requireOrgAccess } from "../lib/org-access";
import { parseBody } from "../lib/validate";

const bodySchema = z.object({
  status: z.enum(["approved", "rejected"], { message: "must be 'approved' or 'rejected'" }),
});

// Approves or rejects a pending membership application. Approving into an org that charges a membership fee makes the new
// member "awaiting payment": their expiresAt is the approval time (already past), so they are not active until they pay.
// Needs the members.review permission in THIS org (the Director has every permission).
// The global admin group gets no access here.
// The student also gets a note ("application approved / not approved"), written in the same transaction as the decision.
export const handler = async (event: ApiEvent) => {
  const { userId: callerId } = getCaller(event);

  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const access = await requireOrgAccess(orgId, callerId, "members.review");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { status } = parsed.data;

  const now = new Date().toISOString();
  let expiresAt: string | undefined;
  let orgName: string | undefined;
  if (status === "approved") {
    // An approval needs the org (its fee decides the expiry); the same read gives the name for the student's note.
    const org = await ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true }));
    expiresAt = org.Item ? approvalExpiresAt(org.Item, now) : undefined;
    orgName = org.Item?.name as string | undefined;
  } else {
    orgName = await readOrgName(orgId);
  }

  try {
    // The decision and the student's note are one transaction. Only a pending application can be decided: when it is not (or
    // does not exist) the member item's condition fails, nothing is written, and the note is not written either.
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: decideMembershipItems({ orgId, userId, status, by: callerId, now, ...(expiresAt && { expiresAt }), ...(orgName && { orgName }) }),
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err) && cancellationCodes(err)[DECIDE_ITEM.member] === "ConditionalCheckFailed") {
      return json(409, { error: "Application not found or already decided" });
    }
    throw err;
  }

  return json(200, { orgId, userId, status });
};
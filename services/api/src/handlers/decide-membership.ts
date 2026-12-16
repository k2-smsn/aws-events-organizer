import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { cancellationCodes, ddb, TABLE, isTransactionCanceled } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { memberKey, orgMetaKey } from "../lib/core/keys";
import { feeOf, termToJoin } from "../lib/membership/membership";
import { DECIDE_ITEM, decideMembershipItems } from "../lib/membership/membership-items";
import { readOrgName } from "../lib/orgs/org-name";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { parseBody } from "../lib/core/validate";

const bodySchema = z.object({
  status: z.enum(["approved", "rejected"], { message: "must be 'approved' or 'rejected'" }),
});

// Approves or rejects a pending membership application. An approval joins the org's running term, if there is one. A member
// approved into an org that charges a membership fee has not paid yet, so they are "awaiting payment" (not active) until they
// pay; their note says so.
// Needs the members.review permission in THIS org (the Director has every permission).
// The global admin group gets no access here.
// The student also gets a note ("application approved / not approved"), and the org's activity log an entry (who decided), both
// written in the same transaction as the decision.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);

  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const access = await requireOrgAccess(orgId, callerId, "members.review");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { status } = parsed.data;

  // The applicant's name, for the log entry (a consistent read; the decision itself re-checks the status).
  const applicant = await ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true, ProjectionExpression: "#name", ExpressionAttributeNames: { "#name": "name" } }));
  const applicantName = applicant.Item?.name as string | undefined;

  const now = new Date().toISOString();
  let feeDue = false;
  let termId: string | undefined;
  let orgName: string | undefined;
  if (status === "approved") {
    // An approval reads the org (its term is joined, its fee decides what the note says); the same read gives the name for the
    // student's note.
    const org = await ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true }));
    feeDue = !!org.Item && feeOf(org.Item) > 0;
    termId = org.Item ? termToJoin(org.Item, now) : undefined;
    orgName = org.Item?.name as string | undefined;
  } else {
    orgName = await readOrgName(orgId);
  }

  try {
    // The decision and the student's note are one transaction. Only a pending application can be decided: when it is not (or
    // does not exist) the member item's condition fails, nothing is written, and the note is not written either.
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          ...decideMembershipItems({ orgId, userId, status, by: callerId, now, feeDue, ...(termId && { termId }), ...(orgName && { orgName }) }),
          logItem({
            orgId,
            action: status === "approved" ? "member.approved" : "member.rejected",
            actor: orgActor(callerId, access.access),
            now,
            target: { userId, ...(applicantName && { name: applicantName }) },
            ...(termId && { details: { termId } }),
          }),
        ],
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
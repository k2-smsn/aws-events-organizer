import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE, isConditionFailed } from "../lib/db";
import { json } from "../lib/http";
import { memberKey } from "../lib/keys";
import { requireOrgAccess } from "../lib/org-access";
import { parseBody } from "../lib/validate";

const bodySchema = z.object({
  status: z.enum(["approved", "rejected"], { message: "must be 'approved' or 'rejected'" }),
});

// Approves or rejects a pending membership application.
// Needs the members.review permission in THIS org (the Director has every permission).
// The global admin group gets no access here.
export const handler = async (event: ApiEvent) => {
  const { userId: callerId } = getCaller(event);

  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const access = await requireOrgAccess(orgId, callerId, "members.review");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { status } = parsed.data;

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: memberKey(orgId, userId),
        // "status" is a reserved word, so it is aliased as #s.
        UpdateExpression: "SET #s = :new, decidedAt = :now, decidedBy = :by",
        // Atomic: only a pending application can be decided. Also fails if the item doesn't exist.
        ConditionExpression: "#s = :pending",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":new": status,
          ":pending": "pending",
          ":now": new Date().toISOString(),
          ":by": callerId,
        },
      })
    );
  } catch (err) {
    if (isConditionFailed(err)) {
      return json(409, { error: "Application not found or already decided" });
    }
    throw err;
  }

  return json(200, { orgId, userId, status });
};
import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE, isConditionFailed } from "../lib/db";
import { json } from "../lib/http";
import { parseBody } from "../lib/validate";

const bodySchema = z.object({
  status: z.enum(["approved", "rejected"], { message: "must be 'approved' or 'rejected'" }),
});

// Approves or rejects a pending membership application.
// TEMPORARY permission check (any officer/admin); Step 6 replaces it with per-org roles.
export const handler = async (event: ApiEvent) => {
  const { userId: callerId, groups } = getCaller(event);

  if (!groups.includes("officer") && !groups.includes("admin")) {
    return json(403, { error: "Officers only" });
  }

  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { status } = parsed.data;

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: TABLE,
        Key: { PK: `ORG#${orgId}`, SK: `MEMBER#${userId}` },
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
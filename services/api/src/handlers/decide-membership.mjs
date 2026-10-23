import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// API Gateway delivers array claims as a string such as "[student admin]".
const parseGroups = (raw) => {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return String(raw).replace(/^\[|\]$/g, "").split(/[\s,]+/).filter(Boolean);
};

// Approves or rejects a pending membership application.
// TEMPORARY permission check (any officer/admin); Step 6 replaces it with per-org roles.
export const handler = async (event) => {
  const claims = event.requestContext.authorizer.jwt.claims;
  const groups = parseGroups(claims["cognito:groups"]);

  if (!groups.includes("officer") && !groups.includes("admin")) {
    return json(403, { error: "Officers only" });
  }

  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  let body;
  try {
    body = JSON.parse(event.body ?? "");
  } catch {
    return json(400, { error: "Body must be valid JSON" });
  }

  if (body.status !== "approved" && body.status !== "rejected") {
    return json(400, { error: "status must be 'approved' or 'rejected'" });
  }

  try {
    await ddb.send(
      new UpdateCommand({
        TableName: process.env.TABLE_NAME,
        Key: { PK: `ORG#${orgId}`, SK: `MEMBER#${userId}` },
        // "status" is a reserved word, so it is aliased as #s.
        UpdateExpression: "SET #s = :new, decidedAt = :now, decidedBy = :by",
        // Atomic: only a pending application can be decided. Also fails if the item doesn't exist.
        ConditionExpression: "#s = :pending",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: {
          ":new": body.status,
          ":pending": "pending",
          ":now": new Date().toISOString(),
          ":by": claims.sub,
        },
      })
    );
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return json(409, { error: "Application not found or already decided" });
    }
    throw err;
  }

  return json(200, { orgId, userId, status: body.status });
};
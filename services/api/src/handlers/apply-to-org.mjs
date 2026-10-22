import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const TABLE = process.env.TABLE_NAME;

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// A signed-in user applies to join an org. Creates a "pending" membership.
export const handler = async (event) => {
  const userId = event.requestContext.authorizer.jwt.claims.sub;
  const orgId = event.pathParameters?.orgId; // filled in by API Gateway from {orgId}

  if (!orgId) return json(400, { error: "orgId is required" });

  // Read the org and the caller's profile in parallel.
  const [org, profile] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `ORG#${orgId}`, SK: "META" } })),
    ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `USER#${userId}`, SK: "PROFILE" } })),
  ]);

  if (!org.Item || org.Item.status !== "active") {
    return json(404, { error: "Org not found" });
  }
  if (!profile.Item) {
    return json(400, { error: "Profile not found" });
  }

  const now = new Date().toISOString();
  const item = {
    PK: `ORG#${orgId}`,
    SK: `MEMBER#${userId}`,
    GSI1PK: `USER#${userId}`, // puts the membership in "a student's orgs"
    GSI1SK: `MEMBER#${orgId}`,
    orgId,
    userId,
    name: profile.Item.name,
    email: profile.Item.email,
    status: "pending",
    appliedAt: now,
  };

  try {
    await ddb.send(
      new PutCommand({
        TableName: TABLE,
        Item: item,
        // Fails if this student already has a membership item for this org.
        ConditionExpression: "attribute_not_exists(PK)",
      })
    );
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return json(409, { error: "You have already applied to this org" });
    }
    throw err;
  }

  return json(201, { orgId, status: item.status, appliedAt: now });
};
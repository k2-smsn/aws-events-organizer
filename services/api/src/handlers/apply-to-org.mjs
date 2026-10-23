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
// Allowed again after a rejection, and only inside the org's application window.
export const handler = async (event) => {
  const userId = event.requestContext.authorizer.jwt.claims.sub;
  const orgId = event.pathParameters?.orgId; // filled in by API Gateway from {orgId}

  if (!orgId) return json(400, { error: "orgId is required" });

  // Read the org and the caller's profile in parallel.
  const [org, profile] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `ORG#${orgId}`, SK: "META" } })),
    ddb.send(new GetCommand({ TableName: TABLE, Key: { PK: `USER#${userId}`, SK: "PROFILE" } })),
  ]);

  // ISO UTC strings sort correctly as plain text, so string comparison is enough.
  // A missing date means that side of the window is unbounded.
  const now = new Date().toISOString();
  const { applicationsOpenAt, applicationsCloseAt } = org.Item ?? {};

  // A not-yet-open org is hidden from the list, so treat it exactly like a nonexistent org.
  const notOpenYet = applicationsOpenAt && now < applicationsOpenAt;
  if (!org.Item || org.Item.status !== "active" || notOpenYet) {
    return json(404, { error: "Org not found" });
  }
  if (!profile.Item) {
    return json(400, { error: "Profile not found" });
  }
  if (applicationsCloseAt && now >= applicationsCloseAt) {
    return json(403, { error: "Applications are closed" });
  }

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
        // Allowed if no membership exists yet, or the previous application was rejected
        // (the rejected item is replaced by this fresh pending one).
        // "status" is a reserved word, so it is aliased as #s.
        ConditionExpression: "attribute_not_exists(PK) OR #s = :rejected",
        ExpressionAttributeNames: { "#s": "status" },
        ExpressionAttributeValues: { ":rejected": "rejected" },
      })
    );
  } catch (err) {
    if (err.name === "ConditionalCheckFailedException") {
      return json(409, { error: "You already have a pending or approved membership for this org" });
    }
    throw err;
  }

  return json(201, { orgId, status: item.status, appliedAt: now });
};
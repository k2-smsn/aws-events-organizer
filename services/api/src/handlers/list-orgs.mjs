import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";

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

// Lists orgs. Any signed-in user may call this; the authorizer already verified the token.
// Orgs whose application window has not opened yet are hidden from everyone except admins.
export const handler = async (event) => {
  const claims = event.requestContext.authorizer.jwt.claims;
  const isAdmin = parseGroups(claims["cognito:groups"]).includes("admin");

  // Query the GSI2 partition "ORGS". Results come back sorted by GSI2SK (lowercase name).
  const result = await ddb.send(
    new QueryCommand({
      TableName: process.env.TABLE_NAME,
      IndexName: "GSI2",
      KeyConditionExpression: "GSI2PK = :pk",
      ExpressionAttributeValues: { ":pk": "ORGS" },
    })
  );

  // ISO UTC strings sort correctly as plain text, so string comparison is enough.
  const now = new Date().toISOString();
  const visible = (result.Items ?? []).filter((o) => {
    if (isAdmin) return true;
    return !(o.applicationsOpenAt && now < o.applicationsOpenAt);
  });

  // Return only the fields the client needs, not internal keys.
  // Orgs created before application windows existed have no dates, so default to null.
  const orgs = visible.map((o) => ({
    orgId: o.orgId,
    name: o.name,
    description: o.description,
    status: o.status,
    applicationsOpenAt: o.applicationsOpenAt ?? null,
    applicationsCloseAt: o.applicationsCloseAt ?? null,
  }));

  return json(200, { orgs });
};
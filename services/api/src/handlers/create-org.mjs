import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// API Gateway delivers array claims as a string such as "[student admin]".
// This turns that into a real array.
const parseGroups = (raw) => {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw;
  return String(raw).replace(/^\[|\]$/g, "").split(/[\s,]+/).filter(Boolean);
};

export const handler = async (event) => {
  const claims = event.requestContext.authorizer.jwt.claims;

  // The authorizer only proves the token is valid. Role checks are ours.
  if (!parseGroups(claims["cognito:groups"]).includes("admin")) {
    return json(403, { error: "Admin only" });
  }

  let body;
  try {
    body = JSON.parse(event.body ?? "");
  } catch {
    return json(400, { error: "Body must be valid JSON" });
  }

  const name = typeof body.name === "string" ? body.name.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";

  if (name.length < 2 || name.length > 80) {
    return json(400, { error: "name must be 2-80 characters" });
  }
  if (description.length > 500) {
    return json(400, { error: "description must be at most 500 characters" });
  }

  const orgId = randomUUID();
  const item = {
    PK: `ORG#${orgId}`,
    SK: "META",
    GSI2PK: "ORGS", // puts the org in the "list all orgs" index
    GSI2SK: name.toLowerCase(), // sorts the list alphabetically
    orgId,
    name,
    description,
    status: "active",
    createdBy: claims.sub,
    createdAt: new Date().toISOString(),
  };

  await ddb.send(
    new PutCommand({
      TableName: process.env.TABLE_NAME,
      Item: item,
      ConditionExpression: "attribute_not_exists(PK)",
    })
  );

  return json(201, {
    orgId: item.orgId,
    name: item.name,
    description: item.description,
    status: item.status,
    createdAt: item.createdAt,
  });
};
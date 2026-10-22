import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// Lists all orgs. Any signed-in user may call this; the authorizer already verified the token.
export const handler = async () => {
  // Query the GSI2 partition "ORGS". Results come back sorted by GSI2SK (lowercase name).
  const result = await ddb.send(
    new QueryCommand({
      TableName: process.env.TABLE_NAME,
      IndexName: "GSI2",
      KeyConditionExpression: "GSI2PK = :pk",
      ExpressionAttributeValues: { ":pk": "ORGS" },
    })
  );

  // Return only the fields the client needs, not internal keys.
  const orgs = (result.Items ?? []).map((o) => ({
    orgId: o.orgId,
    name: o.name,
    description: o.description,
    status: o.status,
  }));

  return json(200, { orgs });
};
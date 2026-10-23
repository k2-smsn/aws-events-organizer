import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, QueryCommand } from "@aws-sdk/lib-dynamodb";

const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const json = (statusCode, body) => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

// Lists the caller's own memberships (any status) via GSI1.
export const handler = async (event) => {
  // Taken from the verified token, so a caller can only see their own memberships.
  const userId = event.requestContext.authorizer.jwt.claims.sub;

  const result = await ddb.send(
    new QueryCommand({
      TableName: process.env.TABLE_NAME,
      IndexName: "GSI1",
      // begins_with keeps tickets (added later in the same partition) out of this list.
      KeyConditionExpression: "GSI1PK = :pk AND begins_with(GSI1SK, :prefix)",
      ExpressionAttributeValues: {
        ":pk": `USER#${userId}`,
        ":prefix": "MEMBER#",
      },
    })
  );

  const memberships = (result.Items ?? []).map((m) => ({
    orgId: m.orgId,
    status: m.status,
    appliedAt: m.appliedAt,
    decidedAt: m.decidedAt ?? null,
  }));

  return json(200, { memberships });
};
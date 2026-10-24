import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE } from "../lib/db";
import { json } from "../lib/http";

// Lists the caller's own memberships (any status) via GSI1.
export const handler = async (event: ApiEvent) => {
  // Taken from the verified token, so a caller can only see their own memberships.
  const { userId } = getCaller(event);

  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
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
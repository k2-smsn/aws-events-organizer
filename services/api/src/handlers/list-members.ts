import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { requireOrgAccess } from "../lib/org-access";

const STATUSES = ["pending", "approved", "rejected"];

// Lists an org's members, oldest application first. Optional ?status= filter.
// Needs members.view or members.review in THIS org (this is how officers find pending applicants).
export const handler = async (event: ApiEvent) => {
  const { userId: callerId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  const access = await requireOrgAccess(orgId, callerId, ["members.view", "members.review"]);
  if (!access.ok) return access.response;

  const status = event.queryStringParameters?.status;
  if (status !== undefined && !STATUSES.includes(status)) {
    return json(400, { error: "status must be pending, approved or rejected" });
  }

  // Read every MEMBER# item in the org's partition. One Query returns at most 1 MB;
  // if there is more, LastEvaluatedKey is set and we continue from there.
  // ConsistentRead makes a just-decided application show up right away.
  const items: Record<string, any>[] = [];
  let startKey: Record<string, any> | undefined;
  do {
    const page = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        KeyConditionExpression: "PK = :pk AND begins_with(SK, :prefix)",
        ExpressionAttributeValues: { ":pk": `ORG#${orgId}`, ":prefix": "MEMBER#" },
        ExclusiveStartKey: startKey,
        ConsistentRead: true,
      })
    );
    items.push(...(page.Items ?? []));
    startKey = page.LastEvaluatedKey;
  } while (startKey);

  // Filter by status in code (at this scale the cost is the same), oldest application first.
  const members = items
    .filter((m) => !status || m.status === status)
    .sort((a, b) => String(a.appliedAt).localeCompare(String(b.appliedAt)))
    .map((m) => ({
      userId: m.userId,
      name: m.name,
      email: m.email,
      status: m.status,
      roleId: m.roleId ?? null,
      appliedAt: m.appliedAt,
      decidedAt: m.decidedAt ?? null,
    }));

  return json(200, { members });
};
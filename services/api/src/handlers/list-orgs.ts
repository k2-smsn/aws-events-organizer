import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE } from "../lib/db";
import { json } from "../lib/http";

// Lists orgs. Any signed-in user may call this; the authorizer already verified the token.
// Orgs whose application window has not opened yet are hidden from everyone except admins.
export const handler = async (event: ApiEvent) => {
  const { groups } = getCaller(event);
  const isAdmin = groups.includes("admin");

  // Query the GSI2 partition "ORGS". Results come back sorted by GSI2SK (lowercase name).
  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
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
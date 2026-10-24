import { randomUUID } from "node:crypto";
import { PutCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { getCaller, type ApiEvent } from "../lib/auth";
import { parseDate } from "../lib/dates";
import { ddb, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { parseBody } from "../lib/validate";

// Request body shape. Zod trims the strings and rejects wrong types or lengths.
// The two dates are only checked for presence here; parseDate validates them below.
const bodySchema = z.object({
  name: z.string().trim().min(2, "must be 2-80 characters").max(80, "must be 2-80 characters"),
  description: z.string().trim().max(500, "must be at most 500 characters").default(""),
  applicationsOpenAt: z.unknown().optional(),
  applicationsCloseAt: z.unknown().optional(),
});

// Admin creates an org.
export const handler = async (event: ApiEvent) => {
  const { userId, groups } = getCaller(event);

  // The authorizer only proves the token is valid. Role checks are ours.
  if (!groups.includes("admin")) {
    return json(403, { error: "Admin only" });
  }

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { name, description } = parsed.data;

  // Optional application window. Missing side = unbounded.
  const opensAt = parseDate(parsed.data.applicationsOpenAt);
  const closesAt = parseDate(parsed.data.applicationsCloseAt);
  if (opensAt === undefined || closesAt === undefined) {
    return json(400, { error: "application dates must be valid date strings (e.g. 2026-11-01T00:00:00+08:00)" });
  }
  if (opensAt && closesAt && closesAt <= opensAt) {
    return json(400, { error: "applicationsCloseAt must be after applicationsOpenAt" });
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
    applicationsOpenAt: opensAt,
    applicationsCloseAt: closesAt,
    createdBy: userId,
    createdAt: new Date().toISOString(),
  };

  await ddb.send(
    new PutCommand({
      TableName: TABLE,
      Item: item,
      ConditionExpression: "attribute_not_exists(PK)",
    })
  );

  return json(201, {
    orgId: item.orgId,
    name: item.name,
    description: item.description,
    status: item.status,
    applicationsOpenAt: item.applicationsOpenAt,
    applicationsCloseAt: item.applicationsCloseAt,
    createdAt: item.createdAt,
  });
};
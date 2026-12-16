import { randomUUID } from "node:crypto";
import { CONTROL_CHARS_MESSAGE, hasControlChars } from "../lib/core/text";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { logItem } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { parseDate } from "../lib/core/dates";
import { ddb, TABLE, isTransactionCanceled } from "../lib/core/db";
import { json } from "../lib/core/http";
import { ORGS_PK, orgMetaKey, orgNameKey } from "../lib/core/keys";
import { orgNameSchema } from "../lib/orgs/org-names";
import { readUserName } from "../lib/account/user-name";
import { parseBody } from "../lib/core/validate";

// Request body shape. Zod trims the strings and rejects wrong types or lengths.
// The two dates are only checked for presence here; parseDate validates them below.
const bodySchema = z.object({
  name: orgNameSchema,
  description: z.string().trim().max(500, "must be at most 500 characters").refine((t) => !hasControlChars(t), CONTROL_CHARS_MESSAGE).default(""),
  applicationsOpenAt: z.unknown().optional(),
  applicationsCloseAt: z.unknown().optional(),
});

// Admin creates an org.
export const handler = async (event: ApiEvent) => {
  const { userId, groups } = getCaller(event);

  // The authorizer only proves the token is valid. Role checks happen here.
  if (!groups.includes("admin")) {
    return json(403, { error: "Admin only" });
  }

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { name, description } = parsed.data;

  // Optional application window. A missing side has no bound.
  const opensAt = parseDate(parsed.data.applicationsOpenAt);
  const closesAt = parseDate(parsed.data.applicationsCloseAt);
  if (opensAt === undefined || closesAt === undefined) {
    return json(400, { error: "application dates must be valid date strings (e.g. 2026-11-01T00:00:00+08:00)" });
  }
  if (opensAt && closesAt && closesAt <= opensAt) {
    return json(400, { error: "applicationsCloseAt must be after applicationsOpenAt" });
  }

  const orgId = randomUUID();
  const adminName = await readUserName(userId); // best effort, for the activity log
  const item = {
    ...orgMetaKey(orgId),
    GSI2PK: ORGS_PK, // puts the org in the "list all orgs" index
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

  // The org and its name guard are written together. If the guard already exists
  // (name taken), the whole transaction is cancelled and nothing is written.
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          { Put: { TableName: TABLE, Item: item, ConditionExpression: "attribute_not_exists(PK)" } },
          {
            Put: {
              TableName: TABLE,
              Item: { ...orgNameKey(name), orgId },
              ConditionExpression: "attribute_not_exists(PK)",
            },
          },
          // The org's activity log starts with who created it, and with what.
          logItem({
            orgId,
            action: "org.created",
            actor: { id: userId, ...(adminName && { name: adminName }) },
            now: item.createdAt,
            target: { name },
            details: { name, description, applicationsOpenAt: opensAt, applicationsCloseAt: closesAt },
          }),
        ],
      })
    );
  } catch (err) {
    // The org ID is a fresh UUID, so the only realistic failure is the name guard.
    if (isTransactionCanceled(err)) return json(409, { error: "An org with that name already exists" });
    throw err;
  }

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
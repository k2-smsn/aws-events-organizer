import { GetCommand, TransactWriteCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { getCaller, type ApiEvent } from "../lib/auth";
import { parseDate } from "../lib/dates";
import { ddb, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { requireOrgAccess } from "../lib/org-access";
import { normalizeOrgName, orgMetaKey, orgNameKey, orgNameSchema } from "../lib/org-names";
import { parseBody } from "../lib/validate";

// Every field is optional, but at least one must be sent.
// For the dates: absent = leave as is, null = clear, string = set (validated below).
const bodySchema = z
  .object({
    name: orgNameSchema.optional(),
    description: z.string().trim().max(500, "must be at most 500 characters").optional(),
    applicationsOpenAt: z.unknown().optional(),
    applicationsCloseAt: z.unknown().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "provide at least one field to change");

// A sent date: null clears it; otherwise parseDate returns an ISO string or undefined (invalid).
const readDate = (sent: unknown): string | null | undefined => (sent === null ? null : parseDate(sent));

// Edit org settings. Needs org.settings.edit in THIS org (the Director has it; the admin group does not).
export const handler = async (event: ApiEvent) => {
  const { userId: callerId } = getCaller(event);
  const { orgId } = event.pathParameters ?? {};
  if (!orgId) return json(400, { error: "orgId is required" });

  const access = await requireOrgAccess(orgId, callerId, "org.settings.edit");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { name, description } = parsed.data;
  const sentOpen = parsed.data.applicationsOpenAt;
  const sentClose = parsed.data.applicationsCloseAt;

  const org = await ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true }));
  if (!org.Item) return json(404, { error: "Org not found" });

  // Work out the final application window (sent value, else the stored one) and validate it as a pair.
  let opensAt: string | null = org.Item.applicationsOpenAt ?? null;
  let closesAt: string | null = org.Item.applicationsCloseAt ?? null;
  if (sentOpen !== undefined) {
    const d = readDate(sentOpen);
    if (d === undefined) return json(400, { error: "applicationsOpenAt must be a valid date string or null" });
    opensAt = d;
  }
  if (sentClose !== undefined) {
    const d = readDate(sentClose);
    if (d === undefined) return json(400, { error: "applicationsCloseAt must be a valid date string or null" });
    closesAt = d;
  }
  if (opensAt && closesAt && closesAt <= opensAt) {
    return json(400, { error: "applicationsCloseAt must be after applicationsOpenAt" });
  }

  const now = new Date().toISOString();

  // Build the update from only the fields that were sent.
  // "name" and "description" are aliased (#n, #d) to stay clear of reserved words.
  // updatedAt is aliased (#u) so ExpressionAttributeNames is never empty (DynamoDB rejects an empty map).
  const sets = ["#u = :now"];
  const names: Record<string, string> = { "#u": "updatedAt" };
  const values: Record<string, unknown> = { ":now": now };
  if (name !== undefined) {
    sets.push("#n = :name", "GSI2SK = :sortName"); // GSI2SK keeps the alphabetical org list in step
    names["#n"] = "name";
    values[":name"] = name;
    values[":sortName"] = name.toLowerCase();
  }
  if (description !== undefined) {
    sets.push("#d = :desc");
    names["#d"] = "description";
    values[":desc"] = description;
  }
  if (sentOpen !== undefined) {
    sets.push("applicationsOpenAt = :open");
    values[":open"] = opensAt;
  }
  if (sentClose !== undefined) {
    sets.push("applicationsCloseAt = :close");
    values[":close"] = closesAt;
  }

  // The org update is always the FIRST transaction item (the error handling below relies on that).
  const items: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
    {
      Update: {
        TableName: TABLE,
        Key: orgMetaKey(orgId),
        UpdateExpression: `SET ${sets.join(", ")}`,
        ConditionExpression: "attribute_exists(PK)",
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      },
    },
  ];

  // A real rename moves the name guard: claim the new name, release the old one.
  // A change that only differs by case or spacing keeps the same guard, so nothing to do.
  if (name !== undefined && normalizeOrgName(name) !== normalizeOrgName(org.Item.name)) {
    items.push({
      Put: {
        TableName: TABLE,
        Item: { ...orgNameKey(name), orgId },
        ConditionExpression: "attribute_not_exists(PK)", // fails if the new name is taken
      },
    });
    items.push({
      Delete: {
        TableName: TABLE,
        Key: orgNameKey(org.Item.name),
        // Only release a guard that is ours (or already missing, e.g. orgs made before guards existed).
        ConditionExpression: "orgId = :me OR attribute_not_exists(PK)",
        ExpressionAttributeValues: { ":me": orgId },
      },
    });
  }

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: items }));
  } catch (err) {
    if (err instanceof Error && err.name === "TransactionCanceledException") {
      // CancellationReasons lines up with the items above: index 0 is the org update.
      const reasons = (err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons;
      if (reasons?.[0]?.Code === "ConditionalCheckFailed") return json(404, { error: "Org not found" });
      return json(409, { error: "An org with that name already exists" });
    }
    throw err;
  }

  return json(200, {
    orgId,
    name: name ?? org.Item.name,
    description: description ?? org.Item.description,
    applicationsOpenAt: opensAt,
    applicationsCloseAt: closesAt,
    updatedAt: now,
  });
};
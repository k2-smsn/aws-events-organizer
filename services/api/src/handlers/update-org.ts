import { randomUUID } from "node:crypto";
import { CONTROL_CHARS_MESSAGE, hasControlChars } from "../lib/core/text";
import { GetCommand, TransactWriteCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { fieldChanges, logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { parseDate } from "../lib/core/dates";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { normalizeName, orgMetaKey, orgNameKey, termEndGsi3 } from "../lib/core/keys";
import { mediaUrl } from "../lib/images/media-url";
import { feeOf } from "../lib/membership/membership";
import { feeLockError, feeSettingsError, termAfterEdit } from "../lib/membership/membership-fee";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { orgNameSchema } from "../lib/orgs/org-names";
import { parseBody } from "../lib/core/validate";

// Every field is optional, but at least one must be sent.
// For the dates: absent leaves it as is, null clears it, and a string sets it, checked below.
const bodySchema = z
  .object({
    name: orgNameSchema.optional(),
    description: z.string().trim().max(500, "must be at most 500 characters").refine((t) => !hasControlChars(t), CONTROL_CHARS_MESSAGE).optional(),
    applicationsOpenAt: z.unknown().optional(),
    applicationsCloseAt: z.unknown().optional(),
    // The membership fee in centavos, where null or 0 means free, and the date every paid membership ends, which null clears.
    membershipFeeCents: z.number().int("must be a whole number of centavos").min(0, "cannot be negative").max(10_000_000, "is too large").nullable().optional(),
    membershipExpiresAt: z.unknown().optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), "provide at least one field to change");

// Edit org settings. Needs org.settings.edit in THIS org (the Director has it; the admin group does not).
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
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
    const d = parseDate(sentOpen); // null clears the date; undefined means invalid
    if (d === undefined) return json(400, { error: "applicationsOpenAt must be a valid date string or null" });
    opensAt = d;
  }
  if (sentClose !== undefined) {
    const d = parseDate(sentClose);
    if (d === undefined) return json(400, { error: "applicationsCloseAt must be a valid date string or null" });
    closesAt = d;
  }
  if (opensAt && closesAt && closesAt <= opensAt) {
    return json(400, { error: "applicationsCloseAt must be after applicationsOpenAt" });
  }

  const now = new Date().toISOString();

  // The membership fee and its end date are checked as a pair, but only when one of them is being changed (so editing the
  // description of an org whose term has ended still works).
  const sentFee = parsed.data.membershipFeeCents;
  const sentEnds = parsed.data.membershipExpiresAt;
  let feeCents = feeOf(org.Item);
  let endsAt: string | null = org.Item.membershipExpiresAt ?? null;
  if (sentFee !== undefined) feeCents = sentFee ?? 0;
  if (sentEnds !== undefined) {
    const d = parseDate(sentEnds);
    if (d === undefined) return json(400, { error: "membershipExpiresAt must be a valid date string or null" });
    endsAt = d;
  }
  if (sentFee !== undefined || sentEnds !== undefined) {
    const problem = feeSettingsError(feeCents, endsAt, now);
    if (problem) return json(400, { error: problem });
  }
  // The fee is fixed while a term runs.
  if (sentFee !== undefined) {
    const locked = feeLockError(org.Item, feeCents, now);
    if (locked) return json(409, { error: locked });
  }

  // Build the update from only the fields that were sent.
  // "name" and "description" are aliased (#n, #d) to stay clear of reserved words.
  // updatedAt is aliased (#u) so ExpressionAttributeNames is never empty (DynamoDB rejects an empty map).
  const sets = ["#u = :now"];
  const names: Record<string, string> = { "#u": "updatedAt" };
  const values: Record<string, unknown> = { ":now": now };
  if (name !== undefined) {
    sets.push("#n = :name", "GSI2SK = :sortName"); // GSI2SK keeps the alphabetical org list in name order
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
  if (sentFee !== undefined) {
    sets.push("membershipFeeCents = :fee");
    values[":fee"] = feeCents;
  }
  // The end date also decides the term (termAfterEdit: edit the running term, or open a new one) and the org's entry in the
  // expiry sweeper's index (TERMENDS / end, see keys.ts). Clearing the date ends the term and takes the org off the index.
  const removes: string[] = [];
  let termAfter: string | null | undefined; // the term after this edit, when the end date was sent
  if (sentEnds !== undefined) {
    sets.push("membershipExpiresAt = :ends");
    values[":ends"] = endsAt;
    const termId = termAfterEdit(org.Item, endsAt, now, randomUUID);
    termAfter = termId;
    names["#term"] = "termId";
    names["#g3pk"] = "GSI3PK";
    names["#g3sk"] = "GSI3SK";
    if (termId !== null && endsAt !== null) {
      sets.push("#term = :term", "#g3pk = :g3pk", "#g3sk = :ends");
      values[":term"] = termId;
      values[":g3pk"] = termEndGsi3(endsAt).GSI3PK;
    } else {
      removes.push("#term", "#g3pk", "#g3sk");
    }
  }

  // The org update is always the FIRST transaction item (the error handling below relies on that).
  const items: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
    {
      Update: {
        TableName: TABLE,
        Key: orgMetaKey(orgId),
        UpdateExpression: `SET ${sets.join(", ")}${removes.length ? ` REMOVE ${removes.join(", ")}` : ""}`,
        ConditionExpression: "attribute_exists(PK)",
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      },
    },
  ];

  // The activity log: who changed the settings, and each sent field before and after (a new term shows as a new termId).
  items.push(
    logItem({
      orgId,
      action: "org.updated",
      actor: orgActor(callerId, access.access),
      now,
      target: { name: (name ?? org.Item.name) as string },
      changes: fieldChanges(org.Item, {
        ...(name !== undefined && { name }),
        ...(description !== undefined && { description }),
        ...(sentOpen !== undefined && { applicationsOpenAt: opensAt }),
        ...(sentClose !== undefined && { applicationsCloseAt: closesAt }),
        ...(sentFee !== undefined && { membershipFeeCents: feeCents }),
        ...(sentEnds !== undefined && { membershipExpiresAt: endsAt, termId: termAfter }),
      }),
    })
  );

  // A real rename moves the name guard: claim the new name, release the old one.
  // A change that only differs by case or spacing keeps the same guard, so nothing to do.
  if (name !== undefined && normalizeName(name) !== normalizeName(org.Item.name)) {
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
        // Only releases a guard this org holds, or one already missing, such as for orgs made before guards existed.
        ConditionExpression: "orgId = :me OR attribute_not_exists(PK)",
        ExpressionAttributeValues: { ":me": orgId },
      },
    });
  }

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: items }));
  } catch (err) {
    if (isTransactionCanceled(err)) {
      // The codes line up with the items above: index 0 is the org update.
      if (cancellationCodes(err)[0] === "ConditionalCheckFailed") return json(404, { error: "Org not found" });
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
    membershipFeeCents: feeCents || null,
    membershipExpiresAt: endsAt,
    logoUrl: mediaUrl(org.Item.logoKey),
    updatedAt: now,
  });
};
import { GetCommand, TransactWriteCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { fieldChanges, logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { normalizeName, roleKey, titleKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { permissionsSchema, titleSchema } from "../lib/orgs/roles";
import { parseBody } from "../lib/core/validate";

// Either field may be sent, but at least one must be.
const bodySchema = z
  .object({ title: titleSchema.optional(), permissions: permissionsSchema.optional() })
  .refine((b) => b.title !== undefined || b.permissions !== undefined, "provide a title or permissions");

// Director edits a custom role's title and/or permissions.
// Members only store the roleId, so a permission change applies to every holder immediately.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, roleId } = event.pathParameters ?? {};
  if (!orgId || !roleId) return json(400, { error: "orgId and roleId are required" });

  const access = await requireOrgAccess(orgId, callerId, "director");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { title, permissions } = parsed.data;

  const role = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: roleKey(orgId, roleId), ConsistentRead: true })
  );
  if (!role.Item) return json(404, { error: "Role not found" });

  const now = new Date().toISOString();

  // Build the update from only the fields that were sent.
  // "title" and "permissions" are aliased (#t, #p) to stay clear of DynamoDB reserved words.
  const sets = ["updatedAt = :now"];
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = { ":now": now };
  if (title !== undefined) {
    sets.push("#t = :title");
    names["#t"] = "title";
    values[":title"] = title;
  }
  if (permissions !== undefined) {
    sets.push("#p = :perms");
    names["#p"] = "permissions";
    values[":perms"] = permissions;
  }

  // The role update is always the FIRST transaction item (the error handling below relies on that).
  const items: NonNullable<TransactWriteCommandInput["TransactItems"]> = [
    {
      Update: {
        TableName: TABLE,
        Key: roleKey(orgId, roleId),
        UpdateExpression: `SET ${sets.join(", ")}`,
        ConditionExpression: "attribute_exists(PK)", // fails if the role was deleted meanwhile
        ExpressionAttributeNames: names,
        ExpressionAttributeValues: values,
      },
    },
  ];

  // A real rename moves the title guard: claim the new title, release the old one.
  // A change that only differs by case or spacing keeps the same guard, so nothing to do.
  if (title !== undefined && normalizeName(title) !== normalizeName(role.Item.title)) {
    items.push({
      Put: {
        TableName: TABLE,
        Item: { ...titleKey(orgId, title), roleId },
        ConditionExpression: "attribute_not_exists(PK)", // fails if the new title is taken
      },
    });
    items.push({ Delete: { TableName: TABLE, Key: titleKey(orgId, role.Item.title) } });
  }

  // The activity log: who changed the role, and each field before and after.
  items.push(
    logItem({
      orgId,
      action: "role.updated",
      actor: orgActor(callerId, access.access),
      now,
      target: { roleId, name: role.Item.title as string },
      changes: fieldChanges(role.Item, { ...(title !== undefined && { title }), ...(permissions !== undefined && { permissions }) }),
    })
  );

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: items }));
  } catch (err) {
    if (isTransactionCanceled(err)) {
      // The codes line up with the items above: index 0 is the role update.
      if (cancellationCodes(err)[0] === "ConditionalCheckFailed") return json(404, { error: "Role not found" });
      return json(409, { error: "A role with that title already exists" });
    }
    throw err;
  }

  return json(200, {
    roleId,
    title: title ?? role.Item.title,
    permissions: permissions ?? role.Item.permissions,
    updatedAt: now,
  });
};
import { randomUUID } from "node:crypto";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE, isTransactionCanceled } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { roleKey, titleKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { permissionsSchema, titleSchema } from "../lib/orgs/roles";
import { parseBody } from "../lib/core/validate";

const bodySchema = z.object({ title: titleSchema, permissions: permissionsSchema });

// Director creates a custom role: a title plus permissions chosen from the fixed list.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  // Role management is Director-only and cannot be granted.
  const access = await requireOrgAccess(orgId, callerId, "director");
  if (!access.ok) return access.response;

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { title, permissions } = parsed.data;

  const roleId = randomUUID();
  const now = new Date().toISOString();

  // Two items written together: the role, and a title guard whose key is the normalized title.
  // The guard's "must not exist" condition fails if another role already uses the title,
  // and then nothing is written.
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          {
            Put: {
              TableName: TABLE,
              Item: {
                ...roleKey(orgId, roleId),
                orgId,
                roleId,
                title,
                permissions,
                createdBy: callerId,
                createdAt: now,
                updatedAt: now,
              },
              ConditionExpression: "attribute_not_exists(PK)",
            },
          },
          {
            Put: {
              TableName: TABLE,
              Item: { ...titleKey(orgId, title), roleId },
              ConditionExpression: "attribute_not_exists(PK)",
            },
          },
          logItem({
            orgId,
            action: "role.created",
            actor: orgActor(callerId, access.access),
            now,
            target: { roleId, name: title },
            details: { title, permissions: permissions.join(", ") },
          }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: "A role with that title already exists" });
    throw err;
  }

  return json(201, { roleId, title, permissions, createdAt: now });
};
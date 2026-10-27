import { randomUUID } from "node:crypto";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { requireOrgAccess } from "../lib/org-access";
import { permissionsSchema, roleKey, titleKey, titleSchema } from "../lib/roles";
import { parseBody } from "../lib/validate";

const bodySchema = z.object({ title: titleSchema, permissions: permissionsSchema });

// Director creates a custom role: a title plus permissions chosen from the fixed list.
export const handler = async (event: ApiEvent) => {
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
        ],
      })
    );
  } catch (err) {
    if (err instanceof Error && err.name === "TransactionCanceledException") {
      return json(409, { error: "A role with that title already exists" });
    }
    throw err;
  }

  return json(201, { roleId, title, permissions, createdAt: now });
};
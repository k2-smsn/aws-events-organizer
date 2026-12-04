import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, isConditionFailed, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { imageTargetOf, removeImageUpdate } from "../lib/image-upload";
import { requireOrgAccess } from "../lib/org-access";
import { deleteQuietly } from "../lib/s3";

// Removes an image: the item stops pointing at it first (conditional write), then the file is deleted.
// DELETE /orgs/{orgId}/logo. Removing when there is no image is fine (200, nothing changes).
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const target = imageTargetOf(event.routeKey, event.pathParameters);
  if (!target) return json(400, { error: "orgId is required" });

  const access = await requireOrgAccess(target.orgId, userId, target.need);
  if (!access.ok) return access.response;

  const item = await ddb.send(new GetCommand({ TableName: TABLE, Key: target.key, ConsistentRead: true }));
  if (!item.Item) return json(404, { error: "Org not found" });

  const currentKey = item.Item[target.field] as string | undefined;
  if (currentKey) {
    try {
      await ddb.send(new UpdateCommand(removeImageUpdate(target, currentKey, new Date().toISOString())));
    } catch (err) {
      if (isConditionFailed(err)) return json(409, { error: "The image was changed by someone else at the same time. Try again." });
      throw err;
    }
    await deleteQuietly(currentKey);
  }

  return json(200, { orgId: target.orgId, [target.urlField]: null });
};

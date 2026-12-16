import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { imageLogItem, imageRefusal, imageTargetOf, removeImageUpdate, targetIds } from "../lib/images/image-upload";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { deleteQuietly } from "../lib/core/s3";

// Removes an image: the item stops pointing at it first (conditional write), then the file is deleted.
// DELETE /orgs/{orgId}/logo and DELETE /orgs/{orgId}/events/{eventId}/cover (also on a recalled event). Removing when
// there is no image is fine (200, nothing changes).
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const target = imageTargetOf(event.routeKey, event.pathParameters);
  if (!target) return json(400, { error: "Path parameters are missing" });

  const access = await requireOrgAccess(target.orgId, userId, target.need);
  if (!access.ok) return access.response;

  const item = await ddb.send(new GetCommand({ TableName: TABLE, Key: target.key, ConsistentRead: true }));
  const refusal = imageRefusal(target, item.Item, false);
  if (refusal) return json(refusal.status, { error: refusal.error });

  const currentKey = item.Item?.[target.field] as string | undefined;
  const removed = { ...targetIds(target), [target.urlField]: null };
  if (currentKey) {
    try {
      const now = new Date().toISOString();
      await ddb.send(
        new TransactWriteCommand({ TransactItems: [{ Update: removeImageUpdate(target, currentKey, now) }, imageLogItem({ target, item: item.Item, actor: orgActor(userId, access.access), now, set: false })] })
      );
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      // The image changed since it was read. Already gone (a double click, or someone else removed it): fine, and that
      // request deletes the file. A NEW image in its place: refuse, so it is not removed unseen.
      const now = await ddb.send(new GetCommand({ TableName: TABLE, Key: target.key, ConsistentRead: true }));
      if (now.Item?.[target.field]) return json(409, { error: "The image was changed by someone else at the same time. Try again." });
      return json(200, removed);
    }
    await deleteQuietly(currentKey);
  }

  return json(200, removed);
};

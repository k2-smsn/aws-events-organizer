import { CopyObjectCommand, DeleteObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { checkImage } from "../lib/images/image-check";
import {
  imageLogItem,
  imageRefusal,
  imageTargetOf,
  incomingKey,
  isUploadId,
  MEDIA_CACHE_CONTROL,
  mediaKey,
  setImageUpdate,
  targetIds,
} from "../lib/images/image-upload";
import { mediaUrl } from "../lib/images/media-url";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { deleteQuietly, isMissingObject, MEDIA_BUCKET, s3 } from "../lib/core/s3";

// Step 3 of an image upload: checks the posted file and makes it the image.
// POST /orgs/{orgId}/logo and POST /orgs/{orgId}/events/{eventId}/cover  {uploadId}
//   0. read the item: it must exist (an event: of this org, and not recalled)
//   1. read incoming/<id> (it must exist and carry this target's tag)
//   2. check it by content: PNG, JPEG or WebP, the declared type, size and pixel limits (a bad file is deleted, 400)
//   3. copy it to media/<id> with a long cache header, then delete incoming/<id>
//   4. set the item's image key with a conditional write (409 if someone changed the image in between: the copy is removed)
//   5. delete the previous image, now that the new one is saved
const NOT_FOUND = { error: "Upload not found: it was never posted, already finished, or expired" };

export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const target = imageTargetOf(event.routeKey, event.pathParameters);
  if (!target) return json(400, { error: "Path parameters are missing" });

  const access = await requireOrgAccess(target.orgId, userId, target.need);
  if (!access.ok) return access.response;

  let uploadId: unknown;
  try {
    uploadId = (JSON.parse(event.body ?? "") as { uploadId?: unknown } | null)?.uploadId;
  } catch {
    return json(400, { error: "Body must be valid JSON" });
  }
  if (!isUploadId(uploadId)) return json(400, { error: "uploadId must be the id returned by upload-url" });

  const item = await ddb.send(new GetCommand({ TableName: TABLE, Key: target.key, ConsistentRead: true }));
  const refusal = imageRefusal(target, item.Item, true);
  if (refusal) return json(refusal.status, { error: refusal.error });
  const previousKey = (item.Item?.[target.field] as string | undefined) ?? null;

  const source = incomingKey(uploadId);
  let upload;
  try {
    upload = await s3.send(new GetObjectCommand({ Bucket: MEDIA_BUCKET, Key: source }));
  } catch (err) {
    if (isMissingObject(err)) return json(404, NOT_FOUND);
    throw err;
  }
  // An upload made for another target is treated as not found (and left alone: it is not ours to delete).
  if (upload.Metadata?.target !== target.tag) return json(404, NOT_FOUND);

  const bytes = (await upload.Body?.transformToByteArray()) ?? new Uint8Array();
  const check = checkImage(bytes, upload.ContentType, target.rules);
  if (!check.ok) {
    await deleteQuietly(source);
    return json(400, { error: check.error });
  }

  const newKey = mediaKey(uploadId);
  await s3.send(
    new CopyObjectCommand({
      Bucket: MEDIA_BUCKET,
      CopySource: `${MEDIA_BUCKET}/${source}`,
      Key: newKey,
      MetadataDirective: "REPLACE", // drop the upload's tag; set the checked type and the cache header
      ContentType: check.info.type,
      CacheControl: MEDIA_CACHE_CONTROL,
    })
  );
  await s3.send(new DeleteObjectCommand({ Bucket: MEDIA_BUCKET, Key: source }));

  try {
    const now = new Date().toISOString();
    await ddb.send(
      new TransactWriteCommand({ TransactItems: [{ Update: setImageUpdate(target, newKey, previousKey, now) }, imageLogItem({ target, item: item.Item, actor: orgActor(userId, access.access), now, set: true })] })
    );
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
    // The item changed since it was read. If it now holds THIS upload's key, the same upload was finished twice at once
    // (a double click): the other request saved it, so this one succeeds too and must not delete the saved file.
    const now = await ddb.send(new GetCommand({ TableName: TABLE, Key: target.key, ConsistentRead: true }));
    if (now.Item?.[target.field] !== newKey) {
      await deleteQuietly(newKey);
      return json(409, { error: "The image was changed by someone else at the same time. Try again." });
    }
  }

  if (previousKey && previousKey !== newKey) await deleteQuietly(previousKey);

  const { width, height, type } = check.info;
  return json(200, { ...targetIds(target), [target.urlField]: mediaUrl(newKey), width, height, contentType: type });
};

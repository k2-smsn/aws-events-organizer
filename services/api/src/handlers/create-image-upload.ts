import { randomUUID } from "node:crypto";
import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { isImageType } from "../lib/images/image-check";
import { imageRefusal, imageTargetOf, incomingKey, UPLOAD_EXPIRES_SECONDS } from "../lib/images/image-upload";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { MEDIA_BUCKET, runtimeCredentials, runtimeRegion } from "../lib/core/s3";
import { presignedPost } from "../lib/images/s3-post-policy";

// The first part of an image upload: hands the browser a signed form for ONE file at incoming/<new id>, valid 5 minutes.
// POST /orgs/{orgId}/logo/upload-url and POST /orgs/{orgId}/events/{eventId}/cover/upload-url
// The body names the contentType: image/png, image/jpeg or image/webp.
// The item is read first, so no form is handed out for an image that could never be saved: a missing event, another org's
// event, a recalled event. Nothing is written. An unused form expires, and a posted but unfinished file is removed after 1 day.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const target = imageTargetOf(event.routeKey, event.pathParameters);
  if (!target) return json(400, { error: "Path parameters are missing" });

  const access = await requireOrgAccess(target.orgId, userId, target.need);
  if (!access.ok) return access.response;

  let contentType: unknown;
  try {
    contentType = (JSON.parse(event.body ?? "") as { contentType?: unknown } | null)?.contentType;
  } catch {
    return json(400, { error: "Body must be valid JSON" });
  }
  if (!isImageType(contentType)) return json(400, { error: "contentType must be image/png, image/jpeg or image/webp" });

  const item = await ddb.send(new GetCommand({ TableName: TABLE, Key: target.key, ConsistentRead: true }));
  const refusal = imageRefusal(target, item.Item, true);
  if (refusal) return json(refusal.status, { error: refusal.error });

  const uploadId = randomUUID();
  const form = presignedPost({
    bucket: MEDIA_BUCKET,
    region: runtimeRegion(),
    key: incomingKey(uploadId),
    contentType,
    maxBytes: target.rules.maxBytes,
    metadata: { target: target.tag },
    credentials: runtimeCredentials(),
    now: new Date(),
    expiresInSeconds: UPLOAD_EXPIRES_SECONDS,
  });

  // The browser posts every field of `fields` first and the file LAST, as a field named "file".
  return json(200, { uploadId, url: form.url, fields: form.fields, maxBytes: target.rules.maxBytes, expiresAt: form.expiresAt });
};

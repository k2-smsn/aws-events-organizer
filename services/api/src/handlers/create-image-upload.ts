import { randomUUID } from "node:crypto";
import { getCaller, type ApiEvent } from "../lib/auth";
import { json } from "../lib/http";
import { isImageType } from "../lib/image-check";
import { imageTargetOf, incomingKey, UPLOAD_EXPIRES_SECONDS } from "../lib/image-upload";
import { requireOrgAccess } from "../lib/org-access";
import { MEDIA_BUCKET, runtimeCredentials, runtimeRegion } from "../lib/s3";
import { presignedPost } from "../lib/s3-post-policy";

// Step 1 of an image upload: hands the browser a signed form for ONE file at incoming/<new id>, valid 5 minutes.
// POST /orgs/{orgId}/logo/upload-url  {contentType: "image/png" | "image/jpeg" | "image/webp"}
// Nothing is written: an unused form simply expires, and a file posted but never finished expires after 1 day.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const target = imageTargetOf(event.routeKey, event.pathParameters);
  if (!target) return json(400, { error: "orgId is required" });

  const access = await requireOrgAccess(target.orgId, userId, target.need);
  if (!access.ok) return access.response;

  let contentType: unknown;
  try {
    contentType = (JSON.parse(event.body ?? "") as { contentType?: unknown } | null)?.contentType;
  } catch {
    return json(400, { error: "Body must be valid JSON" });
  }
  if (!isImageType(contentType)) return json(400, { error: "contentType must be image/png, image/jpeg or image/webp" });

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

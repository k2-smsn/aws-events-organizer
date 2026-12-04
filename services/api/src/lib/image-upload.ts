import { TABLE } from "./db";
import type { UpdateInput } from "./ddb-types";
import type { ImageRules } from "./image-check";
import { orgMetaKey } from "./keys";
import type { Permission } from "./permissions";

// Image uploads (Step 11): one image per thing, in a private media bucket served by its own CloudFront distribution.
// The flow for Ana, Director of Chess Club, replacing the club logo:
//   1. POST .../logo/upload-url {contentType: "image/png"} -> a signed form for incoming/<id>, valid 5 minutes
//   2. Ana's browser posts the file straight to S3 (it never passes through our API)
//   3. POST .../logo {uploadId: <id>} -> the file is checked, copied to media/<id>, incoming/<id> is deleted, and the org
//      item's logoKey is set with a conditional write (only if it still holds the key read in this request)
//   4. the previous logo file is deleted, after the new one is saved
// S3 keys are not DynamoDB keys, so they live here rather than in keys.ts.

export const UPLOAD_EXPIRES_SECONDS = 300;
// What the browser and CloudFront may cache: media keys never change content (a new image gets a new id).
export const MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable";

export const LOGO_RULES: ImageRules = { maxBytes: 2 * 1024 * 1024, minSide: 64, maxSide: 4096 };

export const incomingKey = (uploadId: string) => `incoming/${uploadId}`;
export const mediaKey = (uploadId: string) => `media/${uploadId}`;

// An upload id is a UUID we made in step 1; anything else is refused before S3 is asked.
export const isUploadId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);

// The public address of a stored image, or null when there is none. MEDIA_URL (https://<media distribution domain>) is
// set by Terraform on every Lambda that answers with an image URL.
export const mediaUrl = (key: unknown): string | null =>
  typeof key === "string" && key !== "" ? `${process.env.MEDIA_URL}/${key}` : null;

// What an image route is about: which item holds the image, in which attribute, who may change it, and its rules.
// tag is stored on the upload (x-amz-meta-target) so an upload made for one org's logo cannot be finished for another.
export type ImageTarget = {
  orgId: string;
  need: Permission;
  tag: string;
  key: Record<string, string>;
  field: string; // the item attribute holding the S3 key
  urlField: string; // the response field holding the URL
  rules: ImageRules;
};

const LOGO_ROUTES = new Set(["POST /orgs/{orgId}/logo/upload-url", "POST /orgs/{orgId}/logo", "DELETE /orgs/{orgId}/logo"]);

// The target of a request, from API Gateway's routeKey and path parameters (null = not an image route of ours).
export const imageTargetOf = (routeKey: string | undefined, params: Record<string, string | undefined> | undefined): ImageTarget | null => {
  const orgId = params?.orgId;
  if (!orgId || !routeKey || !LOGO_ROUTES.has(routeKey)) return null;
  return {
    orgId,
    need: "org.settings.edit", // the Director holds every permission
    tag: `org/${orgId}/logo`,
    key: orgMetaKey(orgId),
    field: "logoKey",
    urlField: "logoUrl",
    rules: LOGO_RULES,
  };
};

// Points the item at a new image, only if its image is still the one this request read (null = it had none). If two
// officers finish uploads at the same moment, one write fails instead of both "winning" and a file being lost track of.
export const setImageUpdate = (target: ImageTarget, newKey: string, previousKey: string | null, now: string): UpdateInput => ({
  TableName: TABLE,
  Key: target.key,
  UpdateExpression: "SET #img = :new, #u = :now",
  ConditionExpression: previousKey === null ? "attribute_exists(PK) AND attribute_not_exists(#img)" : "attribute_exists(PK) AND #img = :old",
  ExpressionAttributeNames: { "#img": target.field, "#u": "updatedAt" },
  ExpressionAttributeValues: { ":new": newKey, ":now": now, ...(previousKey === null ? {} : { ":old": previousKey }) },
});

// Removes the image, only if it is still the one this request read.
export const removeImageUpdate = (target: ImageTarget, currentKey: string, now: string): UpdateInput => ({
  TableName: TABLE,
  Key: target.key,
  UpdateExpression: "REMOVE #img SET #u = :now",
  ConditionExpression: "#img = :old",
  ExpressionAttributeNames: { "#img": target.field, "#u": "updatedAt" },
  ExpressionAttributeValues: { ":old": currentKey, ":now": now },
});

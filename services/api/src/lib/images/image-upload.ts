import { logItem, type LogActor } from "../orgs/activity-log";
import { TABLE } from "../core/db";
import type { TransactItem, UpdateInput } from "../core/ddb-types";
import type { ImageRules } from "./image-check";
import { eventMetaKey, orgMetaKey } from "../core/keys";
import type { Permission } from "../orgs/permissions";

// Image uploads: one image per thing, an org logo or an event cover, in a private media bucket served by its own CloudFront
// distribution. The flow for Ana, Director of Chess Club, replacing the club logo:
// First POST /orgs/{orgId}/logo/upload-url with contentType image/png gives a signed form for incoming/<id>, valid 5 minutes.
// Ana's browser posts the file straight to S3. It never passes through the API.
// POST /orgs/{orgId}/logo with the uploadId checks the file, copies it to media/<id> and deletes incoming/<id>. The org item's logoKey
// is set with a conditional write, only if it still holds the key read in this request, in one transaction with the org's
// activity log entry, see imageLogItem.
// Then the previous logo file is deleted, after the new one is saved.
// S3 keys are not DynamoDB keys, so they live here rather than in keys.ts.

export const UPLOAD_EXPIRES_SECONDS = 300;
// What the browser and CloudFront may cache: media keys never change content (a new image gets a new id).
export const MEDIA_CACHE_CONTROL = "public, max-age=31536000, immutable";

export const LOGO_RULES: ImageRules = { maxBytes: 2 * 1024 * 1024, minSide: 64, maxSide: 4096 };
// Covers may be wide banners; only the smallest side differs. The web app shrinks big phone photos before upload.
export const COVER_RULES: ImageRules = { maxBytes: 2 * 1024 * 1024, minSide: 200, maxSide: 4096 };

export const incomingKey = (uploadId: string) => `incoming/${uploadId}`;
export const mediaKey = (uploadId: string) => `media/${uploadId}`;

// An upload id is a UUID made when the form was handed out. Anything else is refused before S3 is asked.
export const isUploadId = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);


// What an image route is about: which item holds the image, in which attribute, who may change it, and its rules.
// tag is stored on the upload (x-amz-meta-target) so an upload made for one org's logo cannot be finished for another.
export type ImageTarget = {
  orgId: string;
  eventId?: string; // set for an event cover
  need: Permission;
  tag: string;
  key: Record<string, string>;
  field: string; // the item attribute holding the S3 key
  urlField: string; // the response field holding the URL
  rules: ImageRules;
  notFound: string; // the 404 message when the item is missing
};

const LOGO_ROUTES = new Set(["POST /orgs/{orgId}/logo/upload-url", "POST /orgs/{orgId}/logo", "DELETE /orgs/{orgId}/logo"]);
const COVER_ROUTES = new Set([
  "POST /orgs/{orgId}/events/{eventId}/cover/upload-url",
  "POST /orgs/{orgId}/events/{eventId}/cover",
  "DELETE /orgs/{orgId}/events/{eventId}/cover",
]);

// The target of a request, from API Gateway's routeKey and path parameters. null means it is not an image route.
export const imageTargetOf = (routeKey: string | undefined, params: Record<string, string | undefined> | undefined): ImageTarget | null => {
  const orgId = params?.orgId;
  if (!orgId || !routeKey) return null;
  if (LOGO_ROUTES.has(routeKey)) {
    return {
      orgId,
      need: "org.settings.edit", // the Director holds every permission
      tag: `org/${orgId}/logo`,
      key: orgMetaKey(orgId),
      field: "logoKey",
      urlField: "logoUrl",
      rules: LOGO_RULES,
      notFound: "Org not found",
    };
  }
  const eventId = params?.eventId;
  if (!eventId || !COVER_ROUTES.has(routeKey)) return null;
  return {
    orgId,
    eventId,
    need: "events.manage",
    tag: `event/${eventId}/cover`,
    key: eventMetaKey(eventId),
    field: "coverKey",
    urlField: "coverUrl",
    rules: COVER_RULES,
    notFound: "Event not found",
  };
};

// The ids a response names: {orgId} for a logo, {orgId, eventId} for a cover.
export const targetIds = (target: ImageTarget): Record<string, string> =>
  target.eventId === undefined ? { orgId: target.orgId } : { orgId: target.orgId, eventId: target.eventId };

// Why this item's image may not be changed, or null when it may. setting means a new image, in upload-url and finish.
// Removing is always allowed on an existing item, because taking an image down never hurts anyone.
// A missing item gives 404.
// An event of ANOTHER org gives 404, or a manager of one org could change another org's covers.
// A recalled event asking for a new image gives 409, because the event is kept as a record.
// A recall landing between this check and the write would still let one cover through. Harmless, so not guarded.
export const imageRefusal = (
  target: ImageTarget,
  item: Record<string, unknown> | undefined,
  setting: boolean
): { status: 404 | 409; error: string } | null => {
  if (!item) return { status: 404, error: target.notFound };
  if (target.eventId === undefined) return null;
  if (item.orgId !== target.orgId) return { status: 404, error: target.notFound };
  if (setting && item.status === "recalled") return { status: 409, error: "This event was recalled; its cover can no longer be changed" };
  return null;
};

// Points the item at a new image, only if its image is still the one this request read, or null when it had none. If two
// officers finish uploads at the same moment, one write fails instead of both winning and a file being lost track of.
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

// The activity log entry of an image change: who set or removed the org logo or an event cover. item is the org or event
// as read before the change, and its name or title names the entry.
export const imageLogItem = (p: { target: ImageTarget; item: Record<string, unknown> | undefined; actor: LogActor; now: string; set: boolean }): TransactItem => {
  const name = (p.target.eventId === undefined ? p.item?.name : p.item?.title) as string | undefined;
  const logo = p.target.eventId === undefined;
  return logItem({
    orgId: p.target.orgId,
    action: logo ? (p.set ? "org.logo_set" : "org.logo_removed") : p.set ? "event.cover_set" : "event.cover_removed",
    actor: p.actor,
    now: p.now,
    target: { ...(!logo && { eventId: p.target.eventId }), ...(name !== undefined && { name }) },
  });
};

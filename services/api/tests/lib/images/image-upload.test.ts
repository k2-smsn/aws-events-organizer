import { describe, expect, it } from "vitest";
import {
  COVER_RULES,
  imageRefusal,
  imageTargetOf,
  incomingKey,
  isUploadId,
  LOGO_RULES,
  mediaKey,
  removeImageUpdate,
  setImageUpdate,
  targetIds,
} from "../../../src/lib/images/image-upload";

const ID = "5b1f8f0e-1111-4222-8333-444455556666";
const target = imageTargetOf("POST /orgs/{orgId}/logo", { orgId: "o1" })!;

describe("keys and ids", () => {
  it("incoming and media keys", () => {
    expect(incomingKey(ID)).toBe(`incoming/${ID}`);
    expect(mediaKey(ID)).toBe(`media/${ID}`);
  });

  it("only a lowercase UUID is an upload id", () => {
    expect(isUploadId(ID)).toBe(true);
    for (const bad of [ID.toUpperCase(), `${ID}x`, "../media/x", `incoming/${ID}`, "", null, 5]) expect(isUploadId(bad), String(bad)).toBe(false);
  });
});

describe("imageTargetOf", () => {
  it("the three logo routes are the org's logo, changed with org.settings.edit", () => {
    for (const route of ["POST /orgs/{orgId}/logo/upload-url", "POST /orgs/{orgId}/logo", "DELETE /orgs/{orgId}/logo"]) {
      expect(imageTargetOf(route, { orgId: "o1" })).toEqual({
        orgId: "o1",
        need: "org.settings.edit",
        tag: "org/o1/logo",
        key: { PK: "ORG#o1", SK: "META" },
        field: "logoKey",
        urlField: "logoUrl",
        rules: LOGO_RULES,
        notFound: "Org not found",
      });
    }
  });

  it("the three cover routes are the event's cover, changed with events.manage", () => {
    const routes = [
      "POST /orgs/{orgId}/events/{eventId}/cover/upload-url",
      "POST /orgs/{orgId}/events/{eventId}/cover",
      "DELETE /orgs/{orgId}/events/{eventId}/cover",
    ];
    for (const route of routes) {
      expect(imageTargetOf(route, { orgId: "o1", eventId: "e1" })).toEqual({
        orgId: "o1",
        eventId: "e1",
        need: "events.manage",
        tag: "event/e1/cover",
        key: { PK: "EVENT#e1", SK: "META" },
        field: "coverKey",
        urlField: "coverUrl",
        rules: COVER_RULES,
        notFound: "Event not found",
      });
    }
  });

  it("logo rules: 2 MiB, 64 to 4096 pixels a side; cover rules: 2 MiB, 200 to 4096", () => {
    expect(LOGO_RULES).toEqual({ maxBytes: 2_097_152, minSide: 64, maxSide: 4096 });
    expect(COVER_RULES).toEqual({ maxBytes: 2_097_152, minSide: 200, maxSide: 4096 });
  });

  it("anything else is not an image route", () => {
    expect(imageTargetOf("POST /orgs/{orgId}/logo", {})).toBeNull();
    expect(imageTargetOf(undefined, { orgId: "o1" })).toBeNull();
    expect(imageTargetOf("PATCH /orgs/{orgId}", { orgId: "o1" })).toBeNull();
    expect(imageTargetOf("POST /orgs/{orgId}/events/{eventId}/cover", { orgId: "o1" })).toBeNull();
    expect(imageTargetOf("POST /orgs/{orgId}/events/{eventId}/cover", { eventId: "e1" })).toBeNull();
  });
});

describe("targetIds", () => {
  it("a logo names its org; a cover names its org and event", () => {
    expect(targetIds(target)).toEqual({ orgId: "o1" });
    expect(targetIds(imageTargetOf("POST /orgs/{orgId}/events/{eventId}/cover", { orgId: "o1", eventId: "e1" })!)).toEqual({ orgId: "o1", eventId: "e1" });
  });
});

describe("imageRefusal", () => {
  const cover = imageTargetOf("POST /orgs/{orgId}/events/{eventId}/cover", { orgId: "o1", eventId: "e1" })!;
  const ev = (more: Record<string, unknown> = {}) => ({ eventId: "e1", orgId: "o1", status: "draft", ...more });

  it("a missing item is 404 with the target's message", () => {
    expect(imageRefusal(target, undefined, true)).toEqual({ status: 404, error: "Org not found" });
    expect(imageRefusal(cover, undefined, false)).toEqual({ status: 404, error: "Event not found" });
  });

  it("an existing org may always change its logo", () => {
    expect(imageRefusal(target, { orgId: "o1" }, true)).toBeNull();
    expect(imageRefusal(target, { orgId: "o1" }, false)).toBeNull();
  });

  it("an event of another org is 404, for set and remove alike", () => {
    expect(imageRefusal(cover, ev({ orgId: "o2" }), true)).toEqual({ status: 404, error: "Event not found" });
    expect(imageRefusal(cover, ev({ orgId: "o2" }), false)).toEqual({ status: 404, error: "Event not found" });
  });

  it("drafts and published events may get a cover; a recalled event may only lose one", () => {
    expect(imageRefusal(cover, ev(), true)).toBeNull();
    expect(imageRefusal(cover, ev({ status: "published" }), true)).toBeNull();
    expect(imageRefusal(cover, ev({ status: "recalled" }), true)).toEqual({ status: 409, error: "This event was recalled; its cover can no longer be changed" });
    expect(imageRefusal(cover, ev({ status: "recalled" }), false)).toBeNull();
  });
});

describe("setImageUpdate", () => {
  it("first image: only if the org exists and has none", () => {
    const u = setImageUpdate(target, `media/${ID}`, null, "now");
    expect(u.Key).toEqual({ PK: "ORG#o1", SK: "META" });
    expect(u.UpdateExpression).toBe("SET #img = :new, #u = :now");
    expect(u.ConditionExpression).toBe("attribute_exists(PK) AND attribute_not_exists(#img)");
    expect(u.ExpressionAttributeNames).toEqual({ "#img": "logoKey", "#u": "updatedAt" });
    expect(u.ExpressionAttributeValues).toEqual({ ":new": `media/${ID}`, ":now": "now" });
  });

  it("replacing: only if the image is still the one read", () => {
    const u = setImageUpdate(target, `media/${ID}`, "media/old", "now");
    expect(u.ConditionExpression).toBe("attribute_exists(PK) AND #img = :old");
    expect(u.ExpressionAttributeValues).toEqual({ ":new": `media/${ID}`, ":now": "now", ":old": "media/old" });
  });
});

describe("removeImageUpdate", () => {
  it("removes the key only if it is still the one read", () => {
    const u = removeImageUpdate(target, "media/old", "now");
    expect(u.UpdateExpression).toBe("REMOVE #img SET #u = :now");
    expect(u.ConditionExpression).toBe("#img = :old");
    expect(u.ExpressionAttributeValues).toEqual({ ":old": "media/old", ":now": "now" });
  });
});

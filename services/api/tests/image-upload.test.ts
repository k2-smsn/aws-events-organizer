import { afterEach, describe, expect, it } from "vitest";
import {
  imageTargetOf,
  incomingKey,
  isUploadId,
  LOGO_RULES,
  mediaKey,
  mediaUrl,
  removeImageUpdate,
  setImageUpdate,
} from "../src/lib/image-upload";

const ID = "5b1f8f0e-1111-4222-8333-444455556666";
const target = imageTargetOf("POST /orgs/{orgId}/logo", { orgId: "o1" })!;

afterEach(() => {
  delete process.env.MEDIA_URL;
});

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

describe("mediaUrl", () => {
  it("joins the media address and the key; nothing stored gives null", () => {
    process.env.MEDIA_URL = "https://d123.cloudfront.net";
    expect(mediaUrl(`media/${ID}`)).toBe(`https://d123.cloudfront.net/media/${ID}`);
    expect(mediaUrl(undefined)).toBeNull();
    expect(mediaUrl("")).toBeNull();
    expect(mediaUrl(7)).toBeNull();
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
      });
    }
  });

  it("logo rules: 2 MiB, 64 to 4096 pixels a side", () => {
    expect(LOGO_RULES).toEqual({ maxBytes: 2_097_152, minSide: 64, maxSide: 4096 });
  });

  it("anything else is not an image route", () => {
    expect(imageTargetOf("POST /orgs/{orgId}/logo", {})).toBeNull();
    expect(imageTargetOf(undefined, { orgId: "o1" })).toBeNull();
    expect(imageTargetOf("PATCH /orgs/{orgId}", { orgId: "o1" })).toBeNull();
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

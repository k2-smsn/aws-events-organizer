import { afterEach, describe, expect, it } from "vitest";
import { mediaUrl } from "../../../src/lib/images/media-url";

afterEach(() => {
  delete process.env.MEDIA_URL;
});

describe("mediaUrl", () => {
  it("joins the media address and the key; nothing stored gives null", () => {
    process.env.MEDIA_URL = "https://d123.cloudfront.net";
    expect(mediaUrl("media/abc")).toBe("https://d123.cloudfront.net/media/abc");
    expect(mediaUrl(undefined)).toBeNull();
    expect(mediaUrl("")).toBeNull();
    expect(mediaUrl(7)).toBeNull();
  });
});

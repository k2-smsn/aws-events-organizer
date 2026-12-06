import { describe, expect, it } from "vitest";
import { imageFileProblem, imageTypeProblem, MAX_IMAGE_BYTES, removeImageConfirm, shrinkSize, shrinkType } from "../src/lib/images";

describe("imageTypeProblem", () => {
  it("accepts PNG, JPEG and WebP", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp"]) expect(imageTypeProblem(type)).toBeNull();
  });
  it("refuses other types", () => expect(imageTypeProblem("image/gif")).toBe("Choose a PNG, JPEG or WebP image."));
});

describe("imageFileProblem", () => {
  it("accepts an image up to 2 MB", () => expect(imageFileProblem({ type: "image/jpeg", size: MAX_IMAGE_BYTES })).toBeNull());
  it("refuses other types", () => expect(imageFileProblem({ type: "image/gif", size: 10 })).toBe("Choose a PNG, JPEG or WebP image."));
  it("refuses an empty file", () => expect(imageFileProblem({ type: "image/png", size: 0 })).toBe("This file is empty."));
  it("refuses a file over 2 MB", () => expect(imageFileProblem({ type: "image/png", size: MAX_IMAGE_BYTES + 1 })).toBe("The image must be 2 MB or smaller."));
});

describe("shrinkSize", () => {
  it("a small picture is sent as it is", () => expect(shrinkSize(1200, 400, 300_000, 2000)).toBeNull());
  it("a big phone photo is scaled to the longest side", () => expect(shrinkSize(4032, 3024, 4_000_000, 2000)).toEqual({ width: 2000, height: 1500 }));
  it("a tall picture scales by its height", () => expect(shrinkSize(3000, 4000, 1_000_000, 1024)).toEqual({ width: 768, height: 1024 }));
  it("too many bytes but few pixels: redrawn at the same size (re-encoding makes it smaller)", () =>
    expect(shrinkSize(1500, 1000, MAX_IMAGE_BYTES + 1, 2000)).toEqual({ width: 1500, height: 1000 }));
});

describe("shrinkType", () => {
  it("PNG stays PNG", () => expect(shrinkType("image/png")).toBe("image/png"));
  it("JPEG and WebP become JPEG", () => {
    expect(shrinkType("image/jpeg")).toBe("image/jpeg");
    expect(shrinkType("image/webp")).toBe("image/jpeg");
  });
});

describe("removeImageConfirm", () => {
  it("names the picture and never promises a new upload (a recalled event cannot get one)", () => {
    expect(removeImageConfirm("cover")).toMatchObject({ title: "Remove the cover?", confirmLabel: "Remove cover", danger: true });
    expect(removeImageConfirm("logo").title).toBe("Remove the logo?");
    expect(removeImageConfirm("cover").body).not.toContain("upload");
  });
});

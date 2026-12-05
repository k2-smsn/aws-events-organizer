import { describe, expect, it } from "vitest";
import { imageFileProblem, MAX_IMAGE_BYTES } from "../src/lib/images";

describe("imageFileProblem", () => {
  it("accepts PNG, JPEG and WebP up to 2 MB", () => {
    expect(imageFileProblem({ type: "image/png", size: 1 })).toBeNull();
    expect(imageFileProblem({ type: "image/jpeg", size: MAX_IMAGE_BYTES })).toBeNull();
    expect(imageFileProblem({ type: "image/webp", size: 5000 })).toBeNull();
  });
  it("refuses other types", () => expect(imageFileProblem({ type: "image/gif", size: 10 })).toBe("Choose a PNG, JPEG or WebP image."));
  it("refuses an empty file", () => expect(imageFileProblem({ type: "image/png", size: 0 })).toBe("This file is empty."));
  it("refuses a file over 2 MB", () => expect(imageFileProblem({ type: "image/png", size: MAX_IMAGE_BYTES + 1 })).toBe("The image must be 2 MB or smaller."));
});

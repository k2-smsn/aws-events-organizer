import { describe, expect, it } from "vitest";
import { hasControlChars } from "../../../src/lib/core/text";

describe("hasControlChars", () => {
  it("finds the null byte, escape, bell and delete", () => {
    for (const c of ["\u0000", "\u001B", "\u0007", "\u007F"]) expect(hasControlChars(`Open${c}Lab`)).toBe(true);
  });

  it("allows tabs and line breaks, which a description may have, and any letters", () => {
    expect(hasControlChars("Line one\nLine two\r\n\tindented")).toBe(false);
    expect(hasControlChars("Baguio Coding Guild: PHP 150.00, ñ, é, 日本")).toBe(false);
  });
});

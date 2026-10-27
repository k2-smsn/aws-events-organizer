import { describe, expect, it } from "vitest";
import { normalizeTitle, permissionsSchema, titleSchema } from "../src/lib/roles";

describe("normalizeTitle", () => {
  it("lowercases, trims and collapses inner spaces", () => {
    expect(normalizeTitle("  Vice   President ")).toBe("vice president");
  });
});

describe("titleSchema", () => {
  it("accepts a normal title and trims it", () => {
    expect(titleSchema.parse("  Treasurer ")).toBe("Treasurer");
  });

  it("rejects too short, too long, and the reserved title in any casing or spacing", () => {
    expect(titleSchema.safeParse("x").success).toBe(false);
    expect(titleSchema.safeParse("a".repeat(41)).success).toBe(false);
    expect(titleSchema.safeParse("Director").success).toBe(false);
    expect(titleSchema.safeParse("  dIrEcToR ").success).toBe(false);
  });
});

describe("permissionsSchema", () => {
  it("accepts valid permissions and removes duplicates", () => {
    expect(permissionsSchema.parse(["events.manage", "events.manage", "members.review"])).toEqual([
      "events.manage",
      "members.review",
    ]);
  });

  it("rejects an empty list and unknown or removed permissions", () => {
    expect(permissionsSchema.safeParse([]).success).toBe(false);
    expect(permissionsSchema.safeParse(["members.view"]).success).toBe(false);
    expect(permissionsSchema.safeParse(["delete.everything"]).success).toBe(false);
  });
});
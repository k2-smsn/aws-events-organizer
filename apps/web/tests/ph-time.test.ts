import { describe, expect, it } from "vitest";
import { formatPh, fromPhInput, toPhInput } from "../src/lib/ph-time";

describe("toPhInput", () => {
  it("adds 8 hours", () => expect(toPhInput("2026-12-05T10:30:00.000Z")).toBe("2026-12-05T18:30"));
  it("crosses midnight", () => expect(toPhInput("2026-12-31T20:00:00.000Z")).toBe("2027-01-01T04:00"));
  it("null is empty", () => expect(toPhInput(null)).toBe(""));
});

describe("fromPhInput", () => {
  it("takes 8 hours off", () => expect(fromPhInput("2026-12-05T18:30")).toBe("2026-12-05T10:30:00.000Z"));
  it("round-trips", () => expect(fromPhInput(toPhInput("2027-03-31T15:59:00.000Z"))).toBe("2027-03-31T15:59:00.000Z"));
  it("refuses empty or partial values", () => {
    for (const bad of ["", "2026-12-05", "2026-12-05T18", "tomorrow"]) expect(fromPhInput(bad)).toBeNull();
  });
});

describe("formatPh", () => {
  it("shows Philippine time with the zone", () => expect(formatPh("2026-12-05T10:30:00.000Z")).toBe("Dec 5, 2026, 6:30 PM PHT"));
});

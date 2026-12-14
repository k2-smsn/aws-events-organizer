import { describe, expect, it } from "vitest";
import { bandOf, BANDS, dateTile } from "../src/lib/card-look";

describe("bandOf", () => {
  it("gives the same band for the same event every time", () => {
    expect(bandOf("d0000000-0000-4000-8000-000000000031")).toBe(bandOf("d0000000-0000-4000-8000-000000000031"));
  });

  it("uses every band across a handful of ids", () => {
    const used = new Set(Array.from({ length: 40 }, (_, i) => bandOf(`event-${i}`)));
    expect(used.size).toBe(BANDS.length);
  });

  it("gives a band for an empty id", () => {
    expect(BANDS).toContain(bandOf(""));
  });
});

describe("dateTile", () => {
  it("shows the month and day in the given time zone", () => {
    // `2026-12-17 06:00` UTC is 2:00 PM on the 17th in Manila.
    expect(dateTile("2026-12-17T06:00:00Z", "Asia/Manila")).toEqual({ month: "DEC", day: "17" });
  });

  it("moves to the next day when the zone is already past midnight", () => {
    // `2026-12-31 17:00` UTC is 1:00 AM on New Year's Day in Manila.
    expect(dateTile("2026-12-31T17:00:00Z", "Asia/Manila")).toEqual({ month: "JAN", day: "1" });
  });

  it("is empty for a broken date", () => {
    expect(dateTile("soon")).toEqual({ month: "", day: "" });
  });
});

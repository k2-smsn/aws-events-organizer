import { describe, expect, it } from "vitest";
import { soonWord } from "../src/lib/when";

// Times are checked in Philippine time (UTC+8), so the result does not depend on the zone the tests run in.
const ZONE = "Asia/Manila";
// The present moment: `2026-12-14 10:00` in Manila.
const NOW = Date.parse("2026-12-14T02:00:00Z");

describe("soonWord", () => {
  it("says Today for a start later the same day", () => {
    expect(soonWord("2026-12-14T10:00:00Z", null, NOW, ZONE)).toBe("Today"); // `18:00` in Manila
    expect(soonWord("2026-12-14T15:59:00Z", null, NOW, ZONE)).toBe("Today"); // `23:59` in Manila
  });

  it("counts calendar days, not 24 hour blocks", () => {
    expect(soonWord("2026-12-14T16:00:00Z", null, NOW, ZONE)).toBe("Tomorrow"); // midnight starting `2026-12-15` in Manila
    expect(soonWord("2026-12-16T01:00:00Z", null, NOW, ZONE)).toBe("In 2 days"); // `2026-12-16 09:00` in Manila
  });

  it("stops at six days, where the date alone reads better", () => {
    expect(soonWord("2026-12-20T02:00:00Z", null, NOW, ZONE)).toBe("In 6 days");
    expect(soonWord("2026-12-21T02:00:00Z", null, NOW, ZONE)).toBeNull();
  });

  it("says Happening now between the start and the end", () => {
    expect(soonWord("2026-12-14T01:00:00Z", "2026-12-14T03:00:00Z", NOW, ZONE)).toBe("Happening now");
  });

  it("says nothing once the event has ended, or has started with no known end", () => {
    expect(soonWord("2026-12-14T00:00:00Z", "2026-12-14T01:00:00Z", NOW, ZONE)).toBeNull();
    expect(soonWord("2026-12-14T01:00:00Z", null, NOW, ZONE)).toBeNull();
  });

  it("says nothing for a broken date", () => {
    expect(soonWord("not a date", null, NOW, ZONE)).toBeNull();
  });
});

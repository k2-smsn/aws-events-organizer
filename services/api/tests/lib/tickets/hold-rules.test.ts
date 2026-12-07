import { describe, expect, it } from "vitest";
import { HOLD_MINUTES, holdWindow, refundableUntil } from "../../../src/lib/tickets/ticket-rules";

describe("holdWindow", () => {
  it("a hold lasts 15 minutes; ttl is the same moment in Unix seconds", () => {
    expect(HOLD_MINUTES).toBe(15);
    const w = holdWindow("2030-01-01T00:00:00.000Z");
    expect(w.expiresAt).toBe("2030-01-01T00:15:00.000Z");
    expect(w.ttl).toBe(Date.parse("2030-01-01T00:15:00.000Z") / 1000);
    expect(Number.isInteger(w.ttl)).toBe(true);
  });
  it("rounds ttl down to whole seconds and keeps the ISO format of every other timestamp", () => {
    const w = holdWindow("2030-01-01T00:00:00.900Z");
    expect(w.expiresAt).toBe("2030-01-01T00:15:00.900Z");
    expect(w.ttl).toBe(Date.parse("2030-01-01T00:15:00.000Z") / 1000);
  });
});

describe("refundableUntil", () => {
  const starts = "2030-06-10T08:00:00.000Z";
  it("until-days-before: start time minus N days", () => {
    expect(refundableUntil({ type: "until-days-before", days: 3 }, starts)).toBe("2030-06-07T08:00:00.000Z");
    expect(refundableUntil({ type: "until-days-before", days: 0 }, starts)).toBe(starts);
  });
  it("none (or a missing policy): no deadline", () => {
    expect(refundableUntil({ type: "none" }, starts)).toBeNull();
    expect(refundableUntil(undefined, starts)).toBeNull();
  });
});
import { describe, expect, it } from "vitest";
import { checkEventTimes } from "../../../src/lib/events/event-model";
import { updateEventSchema } from "../../../src/lib/events/events";
import { parseBody } from "../../../src/lib/core/validate";

const parse = (body: unknown) => parseBody(JSON.stringify(body), updateEventSchema);
const errorOf = (body: unknown) => {
  const r = parse(body);
  return r.ok ? null : r.error;
};

describe("updateEventSchema", () => {
  it("accepts a partial edit and keeps only the sent fields", () => {
    const r = parse({ title: "  New Title  ", startsAt: "2030-05-01T10:00:00Z" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data).toEqual({ title: "New Title", startsAt: "2030-05-01T10:00:00.000Z" });
  });

  it("allows clearing the description with an empty string", () => {
    const r = parse({ description: "   " });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data).toEqual({ description: "" });
  });

  it("requires at least one field", () => {
    expect(errorOf({})).toBe("provide at least one field to change");
  });

  it("rejects fields that cannot be edited here instead of ignoring them", () => {
    expect(errorOf({ visibility: "public" })).toContain("visibility");
    expect(errorOf({ status: "published" })).toContain("status");
    expect(errorOf({ tiers: [] })).toContain("tiers");
  });

  it("validates each field like creating does", () => {
    expect(errorOf({ title: "x" })).toBe("title: must be 2-120 characters");
    expect(errorOf({ location: "x" })).toBe("location: must be 2-200 characters");
    expect(errorOf({ startsAt: "soon" })).toBe("startsAt: must be a valid date and time");
    expect(errorOf({ refundPolicy: { type: "until-days-before", days: 400 } })).toBe("refundPolicy.days: must be 0-365");
    expect(errorOf({ refundPolicy: { type: "none" } })).toBeNull();
  });
});

describe("checkEventTimes", () => {
  const tiers = [{ name: "General" }, { name: "Early", earlyBird: { until: "2030-04-20T00:00:00.000Z" } }];

  it("passes when the end is after the start and early birds end before the start", () => {
    expect(checkEventTimes("2030-05-01T10:00:00.000Z", "2030-05-01T12:00:00.000Z", tiers)).toBeNull();
  });

  it("rejects an end that is not after the start", () => {
    expect(checkEventTimes("2030-05-01T10:00:00.000Z", "2030-05-01T10:00:00.000Z", tiers)).toBe("endsAt: must be after startsAt");
  });

  it("rejects a start that is not after an early-bird deadline", () => {
    expect(checkEventTimes("2030-04-20T00:00:00.000Z", "2030-04-21T00:00:00.000Z", tiers)).toBe(
      'startsAt: must be after the early-bird deadline of tier "Early"'
    );
  });
});
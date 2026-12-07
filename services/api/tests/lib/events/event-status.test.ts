import { describe, expect, it } from "vitest";
import { setEventStatusSchema } from "../../../src/lib/events/event-status";
import { eventGsi2, eventPk, TICKET_PREFIX, tierKey } from "../../../src/lib/core/keys";
import { parseBody } from "../../../src/lib/core/validate";

const errorOf = (body: unknown) => {
  const r = parseBody(JSON.stringify(body), setEventStatusSchema);
  return r.ok ? null : r.error;
};

describe("setEventStatusSchema", () => {
  it("accepts draft and published", () => {
    expect(errorOf({ status: "draft" })).toBeNull();
    expect(errorOf({ status: "published" })).toBeNull();
  });

  it("rejects recalled, unknown values and a missing status", () => {
    expect(errorOf({ status: "recalled" })).toBe("status: must be draft or published");
    expect(errorOf({ status: "live" })).toBe("status: must be draft or published");
    expect(errorOf({})).toBe("status: must be draft or published");
  });

  it("rejects extra fields", () => {
    expect(errorOf({ status: "draft", title: "x" })).toContain("title");
  });
});

describe("event partition keys", () => {
  it("builds ticket prefix, tier key and public-list attributes", () => {
    expect(TICKET_PREFIX).toBe("TICKET#");
    expect(eventPk("e1")).toBe("EVENT#e1");
    expect(tierKey("e1", "t1")).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(eventGsi2("2030-01-01T00:00:00.000Z")).toEqual({ GSI2PK: "EVENTS", GSI2SK: "2030-01-01T00:00:00.000Z" });
  });
});
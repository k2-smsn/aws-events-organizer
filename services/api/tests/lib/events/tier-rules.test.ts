import { describe, expect, it } from "vitest";
import { eventTierUpdate, tierUpdate, type DraftEvent } from "../../../src/lib/events/draft-event";
import { checkTierPrices, nameTaken } from "../../../src/lib/events/tier-rules";
import { setVisibilitySchema, tierBodySchema } from "../../../src/lib/events/tier-schemas";
import { parseBody } from "../../../src/lib/core/validate";

const STARTS = "2030-06-01T08:00:00.000Z";
const BEFORE = "2030-05-01T08:00:00.000Z";
const AFTER = "2030-06-02T08:00:00.000Z";

describe("checkTierPrices", () => {
  it("public needs only the non-member price", () => {
    expect(checkTierPrices("public", STARTS, { nonMemberPriceCents: 100 })).toBeNull();
    expect(checkTierPrices("public", STARTS, {})).toBe("nonMemberPriceCents: is required when visibility is 'public'");
    expect(checkTierPrices("public", STARTS, { nonMemberPriceCents: 100, memberPriceCents: 50 })).toBe(
      "memberPriceCents: is not used when visibility is 'public'"
    );
  });

  it("members needs only the member price", () => {
    expect(checkTierPrices("members", STARTS, { memberPriceCents: 0 })).toBeNull();
    expect(checkTierPrices("members", STARTS, { nonMemberPriceCents: 5 })).toBe(
      "memberPriceCents: is required when visibility is 'members'"
    );
  });

  it("both needs both prices", () => {
    expect(checkTierPrices("both", STARTS, { memberPriceCents: 50, nonMemberPriceCents: 100 })).toBeNull();
    expect(checkTierPrices("both", STARTS, { memberPriceCents: 50 })).toBe(
      "nonMemberPriceCents: is required when visibility is 'both'"
    );
  });

  it("checks the early bird: same fields, deadline before start, strictly lower prices", () => {
    const base = { memberPriceCents: 500, nonMemberPriceCents: 1000 };
    const ok = { ...base, earlyBird: { until: BEFORE, memberPriceCents: 400, nonMemberPriceCents: 900 } };
    expect(checkTierPrices("both", STARTS, ok)).toBeNull();
    expect(checkTierPrices("both", STARTS, { ...base, earlyBird: { until: BEFORE, memberPriceCents: 400 } })).toBe(
      "earlyBird.nonMemberPriceCents: is required when visibility is 'both'"
    );
    expect(checkTierPrices("both", STARTS, { ...ok, earlyBird: { ...ok.earlyBird, until: AFTER } })).toBe(
      "earlyBird.until: must be before the event starts"
    );
    expect(checkTierPrices("both", STARTS, { ...ok, earlyBird: { ...ok.earlyBird, memberPriceCents: 500 } })).toBe(
      "earlyBird.memberPriceCents: must be lower than the regular price"
    );
    expect(checkTierPrices("both", STARTS, { ...ok, earlyBird: { ...ok.earlyBird, nonMemberPriceCents: 1000 } })).toBe(
      "earlyBird.nonMemberPriceCents: must be lower than the regular price"
    );
  });

  it("prefixes the path (used for tiers.N. in set-visibility)", () => {
    expect(checkTierPrices("public", STARTS, {}, "tiers.2.")).toBe(
      "tiers.2.nonMemberPriceCents: is required when visibility is 'public'"
    );
  });
});

describe("nameTaken", () => {
  const tiers = [
    { tierId: "a", name: "VIP" },
    { tierId: "b", name: "General  Admission" },
  ];
  it("ignores case and spacing", () => {
    expect(nameTaken(tiers, " vip ")).toBe(true);
    expect(nameTaken(tiers, "general admission")).toBe(true);
    expect(nameTaken(tiers, "Student")).toBe(false);
  });
  it("lets a tier keep its own name", () => {
    expect(nameTaken(tiers, "vip", "a")).toBe(false);
    expect(nameTaken(tiers, "vip", "b")).toBe(true);
  });
});

describe("tier body schema", () => {
  it("accepts a valid tier and trims the name", () => {
    const r = parseBody(JSON.stringify({ name: "  VIP ", capacity: 5, nonMemberPriceCents: 2500 }), tierBodySchema);
    expect(r).toEqual({ ok: true, data: { name: "VIP", capacity: 5, nonMemberPriceCents: 2500 } });
  });
  it("rejects unknown keys", () => {
    const r = parseBody(JSON.stringify({ name: "VIP", capacity: 5, taken: 3 }), tierBodySchema);
    expect(r).toEqual({ ok: false, error: 'Unrecognized key: "taken"' });
    const r2 = parseBody(JSON.stringify({ name: "VIP", capacity: 5, tierId: "x" }), tierBodySchema);
    expect(r2.ok).toBe(false);
  });
  it("rejects bad capacity and price", () => {
    expect(parseBody(JSON.stringify({ name: "VIP", capacity: 0 }), tierBodySchema).ok).toBe(false);
    expect(parseBody(JSON.stringify({ name: "VIP", capacity: 100001 }), tierBodySchema).ok).toBe(false);
    expect(parseBody(JSON.stringify({ name: "VIP", capacity: 5, nonMemberPriceCents: -1 }), tierBodySchema).ok).toBe(false);
  });
});

describe("set visibility schema", () => {
  const good = { visibility: "both", tiers: [{ tierId: "a", memberPriceCents: 2500, nonMemberPriceCents: 3000 }] };
  it("accepts a valid body", () => {
    expect(parseBody(JSON.stringify(good), setVisibilitySchema).ok).toBe(true);
  });
  it("rejects a bad visibility, empty tiers and extra tier keys", () => {
    expect(parseBody(JSON.stringify({ ...good, visibility: "private" }), setVisibilitySchema).ok).toBe(false);
    expect(parseBody(JSON.stringify({ ...good, tiers: [] }), setVisibilitySchema).ok).toBe(false);
    const extra = { ...good, tiers: [{ ...good.tiers[0], name: "x" }] };
    expect(parseBody(JSON.stringify(extra), setVisibilitySchema)).toEqual({
      ok: false,
      error: 'tiers.0: Unrecognized key: "name"',
    });
  });
  it("rejects a tier id longer than 64 characters", () => {
    const long = { ...good, tiers: [{ ...good.tiers[0], tierId: "t".repeat(65) }] };
    expect(parseBody(JSON.stringify(long), setVisibilitySchema)).toEqual({ ok: false, error: "tiers.0.tierId: is too long" });
  });
});

// The optimistic lock: every tier change must be conditional on the event still being the draft that was read.
describe("transaction items", () => {
  const draft: DraftEvent = { eventId: "e1", title: "Gala", startsAt: STARTS, visibility: "public", updatedAt: "2030-01-01T00:00:00.000Z", tiers: [] };

  it("event update is conditional on status = draft and the updatedAt we read", () => {
    const u = eventTierUpdate(draft, [], "2030-01-02T00:00:00.000Z").Update!;
    expect(u.ConditionExpression).toBe("#status = :draft AND #u = :seen");
    expect(u.ExpressionAttributeValues).toMatchObject({ ":draft": "draft", ":seen": draft.updatedAt, ":now": "2030-01-02T00:00:00.000Z" });
    expect(u.UpdateExpression).toBe("SET #ts = :ts, #u = :now");
  });

  it("event update also sets the visibility when it changes", () => {
    const u = eventTierUpdate(draft, [], "2030-01-02T00:00:00.000Z", "both").Update!;
    expect(u.UpdateExpression).toBe("SET #ts = :ts, #u = :now, #vis = :vis");
    expect(u.ExpressionAttributeNames).toMatchObject({ "#vis": "visibility" });
  });

  it("tier update sets present price fields and removes absent ones", () => {
    const u = tierUpdate("e1", "t1", { nonMemberPriceCents: 700 }, "now", { name: "VIP", capacity: 9 }).Update!;
    expect(u.UpdateExpression).toBe(
      "SET #u = :now, #name = :name, #capacity = :capacity, #nonMemberPriceCents = :nonMemberPriceCents REMOVE #memberPriceCents, #earlyBird"
    );
    expect(u.ConditionExpression).toBe("attribute_exists(PK)");
    expect(Object.keys(u.ExpressionAttributeNames!).sort()).toEqual(
      ["#capacity", "#earlyBird", "#memberPriceCents", "#name", "#nonMemberPriceCents", "#u"].sort()
    );
  });

  it("tier update without name and capacity (visibility change) leaves them alone", () => {
    const u = tierUpdate("e1", "t1", { memberPriceCents: 1, nonMemberPriceCents: 2 }, "now").Update!;
    expect(u.UpdateExpression).toBe(
      "SET #u = :now, #memberPriceCents = :memberPriceCents, #nonMemberPriceCents = :nonMemberPriceCents REMOVE #earlyBird"
    );
  });
});
import { describe, expect, it } from "vitest";
import { eventTierUpdate, tierUpdate } from "../src/lib/draft-event";
import { claimItems, soldOutUpdateInput } from "../src/lib/ticket-claim";
import { RESERVED_WORDS, unaliasedReserved } from "./reserved-words";

// DynamoDB rejects an expression that uses a reserved word (capacity, status, name, ttl, type, ...) as a bare
// attribute name with a ValidationException, which our handlers turn into a 500. Every expression we build
// in a lib helper is scanned here, so such a mistake fails the tests instead of production.
const expressionsOf = (item: Record<string, unknown> | undefined): string[] => {
  if (!item) return [];
  const out: string[] = [];
  for (const key of ["UpdateExpression", "ConditionExpression"]) {
    const value = item[key];
    if (typeof value === "string") out.push(value);
  }
  return out;
};

describe("reserved words", () => {
  it("the guard itself works", () => {
    expect(RESERVED_WORDS.has("CAPACITY")).toBe(true);
    expect(RESERVED_WORDS.has("STATUS")).toBe(true);
    expect(RESERVED_WORDS.size).toBeGreaterThan(500);
    expect(unaliasedReserved("taken < capacity")).toEqual(["capacity"]);
    expect(unaliasedReserved("#taken < #capacity")).toEqual([]);
    expect(unaliasedReserved("attribute_not_exists(PK) OR #status IN (:a, :b)")).toEqual([]);
    expect(unaliasedReserved("SET taken = taken + :one")).toEqual([]);
    expect(unaliasedReserved("SET name = :n")).toEqual(["name"]);
  });

  it("claim transaction expressions use no bare reserved word", () => {
    const items = claimItems({ eventId: "e", orgId: "o", userId: "u", tierId: "t", startsAt: "s", pricePaidCents: 0, now: "n" });
    for (const item of items) {
      const body = (item.Update ?? item.Put ?? item.ConditionCheck) as Record<string, unknown>;
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
    }
  });

  it("sold-out update uses no bare reserved word", () => {
    const input = soldOutUpdateInput("e");
    for (const expression of [input.UpdateExpression, input.ConditionExpression]) expect(unaliasedReserved(expression), expression).toEqual([]);
  });

  it("draft tier-change expressions use no bare reserved word", () => {
    const draft = { eventId: "e", startsAt: "s", visibility: "public" as const, updatedAt: "u", tiers: [] };
    const items = [
      eventTierUpdate(draft, [], "now"),
      eventTierUpdate(draft, [], "now", "both"),
      tierUpdate("e", "t", { nonMemberPriceCents: 1 }, "now", { name: "n", capacity: 1 }),
      tierUpdate("e", "t", {}, "now"),
    ];
    for (const item of items) for (const expression of expressionsOf(item.Update as Record<string, unknown>)) expect(unaliasedReserved(expression), expression).toEqual([]);
  });
});
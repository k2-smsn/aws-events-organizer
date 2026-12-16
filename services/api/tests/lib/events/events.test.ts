import { describe, expect, it } from "vitest";
import { pricesFor, tierSummary } from "../../../src/lib/events/event-model";
import { createEventSchema } from "../../../src/lib/events/events";
import { eventGsi1, eventGsi2, eventMetaKey, tierKey } from "../../../src/lib/core/keys";
import { MIN_PAID_PRICE_CENTS } from "../../../src/lib/payments/payment-rules";
import { parseBody } from "../../../src/lib/core/validate";

// A valid event for visibility "both"; each test changes one thing.
const base = () => ({
  title: "Welcome Night",
  location: "Main Hall",
  startsAt: "2030-05-01T10:00:00Z",
  endsAt: "2030-05-01T12:00:00Z",
  visibility: "both",
  tiers: [{ name: "General", capacity: 50, memberPriceCents: 10000, nonMemberPriceCents: 15000 }],
});

const parse = (body: unknown) => parseBody(JSON.stringify(body), createEventSchema);
const errorOf = (body: unknown) => {
  const r = parse(body);
  return r.ok ? null : r.error;
};

describe("createEventSchema", () => {
  it("accepts a valid event and fills defaults", () => {
    const r = parse(base());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.status).toBe("draft");
    expect(r.data.description).toBe("");
    expect(r.data.refundPolicy).toEqual({ type: "none" });
    expect(r.data.startsAt).toBe("2030-05-01T10:00:00.000Z");
  });

  it("refuses control characters in the texts but keeps line breaks in the description", () => {
    expect(errorOf({ ...base(), title: "Open\u0000Lab" })).toBe("title: must not contain control characters");
    expect(errorOf({ ...base(), location: "Room\u001B101" })).toBe("location: must not contain control characters");
    expect(parse({ ...base(), description: "Bring a laptop.\nSnacks provided." }).ok).toBe(true);
  });

  it("checks end after start, tier count and visibility values", () => {
    expect(errorOf({ ...base(), endsAt: "2030-05-01T10:00:00Z" })).toBe("endsAt: must be after startsAt");
    expect(errorOf({ ...base(), tiers: [] })).toBe("tiers: add at least one tier");
    expect(errorOf({ ...base(), visibility: "secret" })).toBe("visibility: must be public, members or both");
    expect(errorOf({ ...base(), startsAt: "soon" })).toBe("startsAt: must be a valid date and time");
  });

  it("requires exactly the price fields the visibility uses", () => {
    const tier = { name: "General", capacity: 5 };
    expect(errorOf({ ...base(), visibility: "public", tiers: [{ ...tier, nonMemberPriceCents: 0 }] })).toBeNull();
    expect(errorOf({ ...base(), visibility: "public", tiers: [{ ...tier, nonMemberPriceCents: 0, memberPriceCents: 0 }] })).toBe(
      "tiers.0.memberPriceCents: is not used when visibility is 'public'"
    );
    expect(errorOf({ ...base(), visibility: "members", tiers: [{ ...tier, memberPriceCents: 2500 }] })).toBeNull();
    expect(errorOf({ ...base(), visibility: "both", tiers: [{ ...tier, memberPriceCents: 2500 }] })).toBe(
      "tiers.0.nonMemberPriceCents: is required when visibility is 'both'"
    );
  });

  it("rejects bad prices and capacities", () => {
    const t = (patch: object) => ({ ...base(), tiers: [{ ...base().tiers[0], ...patch }] });
    expect(errorOf(t({ memberPriceCents: -1 }))).toBe("tiers.0.memberPriceCents: cannot be negative");
    expect(errorOf(t({ memberPriceCents: 12.5 }))).toBe("tiers.0.memberPriceCents: must be a whole number of centavos");
    expect(errorOf(t({ capacity: 0 }))).toBe("tiers.0.capacity: must be at least 1");
  });

  it("makes tier names unique ignoring case and spacing", () => {
    const tier = (name: string) => ({ name, capacity: 5, memberPriceCents: 2500, nonMemberPriceCents: 3000 });
    expect(errorOf({ ...base(), tiers: [tier("VIP"), tier("  vip ")] })).toBe("tiers.1.name: tier names must be unique");
  });

  it("validates early bird: real discount, before the event, right price fields", () => {
    const eb = (patch: object) => ({
      ...base(),
      tiers: [
        {
          ...base().tiers[0],
          earlyBird: { until: "2030-04-01T00:00:00Z", memberPriceCents: 8000, nonMemberPriceCents: 12000, ...patch },
        },
      ],
    });
    expect(errorOf(eb({}))).toBeNull();
    expect(errorOf(eb({ memberPriceCents: 10000 }))).toBe("tiers.0.earlyBird.memberPriceCents: must be lower than the regular price");
    expect(errorOf(eb({ until: "2030-05-01T10:00:00Z" }))).toBe("tiers.0.earlyBird.until: must be before the event starts");
    expect(errorOf(eb({ nonMemberPriceCents: undefined }))).toBe(
      "tiers.0.earlyBird.nonMemberPriceCents: is required when visibility is 'both'"
    );
  });

  it("validates the refund policy", () => {
    expect(errorOf({ ...base(), refundPolicy: { type: "until-days-before", days: 3 } })).toBeNull();
    expect(errorOf({ ...base(), refundPolicy: { type: "until-days-before", days: -1 } })).toBe("refundPolicy.days: must be 0-365");
    expect(errorOf({ ...base(), refundPolicy: { type: "always" } })).not.toBeNull();
  });
});

describe("event model and keys", () => {
  it("pricesFor says which price fields each visibility uses", () => {
    expect(pricesFor("public")).toEqual({ member: false, nonMember: true });
    expect(pricesFor("members")).toEqual({ member: true, nonMember: false });
    expect(pricesFor("both")).toEqual({ member: true, nonMember: true });
  });

  it("tierSummary keeps prices but not capacity", () => {
    const s = tierSummary("t1", { name: "General", capacity: 50, memberPriceCents: 100, nonMemberPriceCents: 200 });
    expect(s).toEqual({ tierId: "t1", name: "General", memberPriceCents: 100, nonMemberPriceCents: 200 });
  });

  it("builds event keys in the documented formats", () => {
    expect(eventMetaKey("e1")).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(tierKey("e1", "t1")).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(eventGsi1("o1", "2030-05-01T10:00:00.000Z")).toEqual({ GSI1PK: "ORG#o1", GSI1SK: "EVENT#2030-05-01T10:00:00.000Z" });
    expect(eventGsi2("2030-05-01T10:00:00.000Z")).toEqual({ GSI2PK: "EVENTS", GSI2SK: "2030-05-01T10:00:00.000Z" });
  });
});

describe("price floor", () => {
  const base = (price: number) => ({
    title: "Tech Fair", location: "Baguio", startsAt: "2030-05-01T00:00:00Z", endsAt: "2030-05-02T00:00:00Z", visibility: "public",
    tiers: [{ name: "General", capacity: 5, nonMemberPriceCents: price }],
  });
  const message = (price: number) => {
    const r = createEventSchema.safeParse(base(price));
    return r.success ? null : r.error.issues[0]!.message;
  };
  it("a price must be free or payable online", () => {
    expect(message(0)).toBeNull();
    expect(message(MIN_PAID_PRICE_CENTS)).toBeNull();
    expect(message(15000)).toBeNull();
    expect(message(1)).toContain("0 (free) or at least 2000");
    expect(message(MIN_PAID_PRICE_CENTS - 1)).toContain("at least 2000");
  });
});

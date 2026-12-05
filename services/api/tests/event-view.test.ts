import { describe, expect, it, vi } from "vitest";
import { eventGsi1, eventGsi1Sk, holdGsi3, holdPk, memberTermGsi3 } from "../src/lib/keys";
import { activeOrgIds, isActiveMember } from "../src/lib/membership";
import { decodeCursor, encodeCursor, parseListQuery } from "../src/lib/paging";
import { availableTickets, effectivePrice, lowestPrice } from "../src/lib/pricing";

// collectEvents reads through ddb.send: replace it with canned query pages.
const pages = vi.hoisted(() => ({ queue: [] as { Items: Record<string, unknown>[]; LastEvaluatedKey?: Record<string, unknown> }[] }));
vi.mock("../src/lib/db", () => ({
  TABLE: "test-table",
  ddb: { send: vi.fn(async () => pages.queue.shift()) },
}));
import { ddb } from "../src/lib/db";
import { collectEvents, toCard } from "../src/lib/event-view";

const NOW = "2030-01-01T00:00:00.000Z";
const SOON = "2030-01-10T00:00:00.000Z";
const LATER = "2029-12-01T00:00:00.000Z";

describe("effectivePrice", () => {
  const tier = { memberPriceCents: 500, nonMemberPriceCents: 1000 };
  it("public: everyone pays the non-member price", () => {
    expect(effectivePrice("public", true, { nonMemberPriceCents: 1000 }, NOW)?.priceCents).toBe(1000);
    expect(effectivePrice("public", false, { nonMemberPriceCents: 1000 }, NOW)?.priceCents).toBe(1000);
  });
  it("members: members pay the member price, others cannot buy", () => {
    expect(effectivePrice("members", true, { memberPriceCents: 500 }, NOW)?.priceCents).toBe(500);
    expect(effectivePrice("members", false, { memberPriceCents: 500 }, NOW)).toBeNull();
  });
  it("both: members pay the member price, others the non-member price", () => {
    expect(effectivePrice("both", true, tier, NOW)?.priceCents).toBe(500);
    expect(effectivePrice("both", false, tier, NOW)?.priceCents).toBe(1000);
  });
  it("applies the early bird before its deadline, with the viewer's audience price", () => {
    const withEarly = { ...tier, earlyBird: { until: SOON, memberPriceCents: 300, nonMemberPriceCents: 700 } };
    expect(effectivePrice("both", true, withEarly, NOW)).toEqual({ priceCents: 300, regularPriceCents: 500, earlyBirdActive: true });
    expect(effectivePrice("both", false, withEarly, NOW)).toEqual({ priceCents: 700, regularPriceCents: 1000, earlyBirdActive: true });
  });
  it("an early bird is over at its deadline and after it", () => {
    const withEarly = { ...tier, earlyBird: { until: NOW, memberPriceCents: 300, nonMemberPriceCents: 700 } };
    expect(effectivePrice("both", false, withEarly, NOW)).toEqual({ priceCents: 1000, regularPriceCents: 1000, earlyBirdActive: false });
    expect(effectivePrice("both", false, withEarly, SOON)?.earlyBirdActive).toBe(false);
  });
  it("free is a valid price and a missing price field means no price", () => {
    expect(effectivePrice("public", false, { nonMemberPriceCents: 0 }, NOW)?.priceCents).toBe(0);
    expect(effectivePrice("public", false, {}, NOW)).toBeNull();
  });
});

describe("lowestPrice", () => {
  it("is the cheapest tier for this viewer and flags an active early bird", () => {
    const tiers = [{ nonMemberPriceCents: 1000 }, { nonMemberPriceCents: 2500, earlyBird: { until: SOON, nonMemberPriceCents: 800 } }];
    expect(lowestPrice("public", false, tiers, NOW)).toEqual({ fromPriceCents: 800, earlyBirdActive: true });
    expect(lowestPrice("public", false, tiers, "2030-02-01T00:00:00.000Z")).toEqual({ fromPriceCents: 1000, earlyBirdActive: false });
  });
  it("is null when the viewer cannot buy any tier", () => {
    expect(lowestPrice("members", false, [{ memberPriceCents: 1 }], NOW)).toBeNull();
    expect(lowestPrice("public", false, [], NOW)).toBeNull();
  });
});

describe("availableTickets", () => {
  it("is capacity - taken while the tier has room (expired holds are not looked at)", () => {
    expect(availableTickets(10, 4, 0)).toBe(6);
    expect(availableTickets(10, 4, 3)).toBe(6);
  });
  it("adds expired holds back only when the tier looks full", () => {
    expect(availableTickets(5, 5, 0)).toBe(0);
    expect(availableTickets(5, 5, 2)).toBe(2);
    expect(availableTickets(5, 5, 9)).toBe(5); // never more than capacity
  });
});

describe("isActiveMember / activeOrgIds", () => {
  it("counts only approved members whose expiry is missing or in the future", () => {
    expect(isActiveMember({ status: "approved" }, NOW)).toBe(true);
    expect(isActiveMember({ status: "approved", expiresAt: SOON }, NOW)).toBe(true);
    expect(isActiveMember({ status: "approved", expiresAt: LATER }, NOW)).toBe(false);
    expect(isActiveMember({ status: "approved", expiresAt: NOW }, NOW)).toBe(false);
    expect(isActiveMember({ status: "pending" }, NOW)).toBe(false);
    expect(isActiveMember({ status: "rejected" }, NOW)).toBe(false);
    expect(isActiveMember(undefined, NOW)).toBe(false);
  });
  it("lists the org ids of active memberships", () => {
    const items = [
      { orgId: "a", status: "approved" },
      { orgId: "b", status: "pending" },
      { orgId: "c", status: "approved", expiresAt: LATER },
    ];
    expect([...activeOrgIds(items, NOW)]).toEqual(["a"]);
  });
});

describe("paging", () => {
  const attrs = ["PK", "SK", "GSI2PK", "GSI2SK"];
  const key = { PK: "EVENT#1", SK: "META", GSI2PK: "EVENTS", GSI2SK: SOON };
  it("round-trips a cursor and rejects anything that is not exactly the index key", () => {
    expect(decodeCursor(encodeCursor(key), attrs)).toEqual(key);
    expect(decodeCursor("not-base64-json", attrs)).toBeNull();
    expect(decodeCursor(encodeCursor({ ...key, extra: "x" }), attrs)).toBeNull();
    expect(decodeCursor(encodeCursor({ PK: "a" }), attrs)).toBeNull();
    expect(decodeCursor(encodeCursor({ ...key, SK: 5 }), attrs)).toBeNull();
    expect(decodeCursor(Buffer.from("[1,2]").toString("base64url"), attrs)).toBeNull();
  });
  it("parses limit, past and cursor with defaults", () => {
    expect(parseListQuery(undefined, attrs)).toEqual({ ok: true, query: { limit: 20, past: false } });
    expect(parseListQuery({ limit: "50", past: "true" }, attrs)).toEqual({ ok: true, query: { limit: 50, past: true } });
    const withCursor = parseListQuery({ cursor: encodeCursor(key) }, attrs);
    expect(withCursor).toEqual({ ok: true, query: { limit: 20, past: false, cursor: key } });
  });
  it("rejects bad values", () => {
    for (const qs of [{ limit: "0" }, { limit: "51" }, { limit: "abc" }, { limit: "-1" }, { limit: "2.5" }]) {
      expect(parseListQuery(qs, attrs).ok).toBe(false);
    }
    expect(parseListQuery({ past: "maybe" }, attrs)).toEqual({ ok: false, error: "past: must be true or false" });
    expect(parseListQuery({ cursor: "zzz" }, attrs)).toEqual({ ok: false, error: "cursor: invalid" });
  });
});

describe("keys", () => {
  it("eventGsi1Sk matches the sort key eventGsi1 writes", () => {
    expect(eventGsi1("o1", SOON).GSI1SK).toBe(eventGsi1Sk(SOON));
  });
  it("hold keys: GSI3 partition per event, sort key = expiry", () => {
    expect(holdPk("e1")).toBe("HOLD#e1");
    expect(holdGsi3("e1", SOON)).toEqual({ GSI3PK: "HOLD#e1", GSI3SK: SOON });
    expect(memberTermGsi3(SOON)).toEqual({ GSI3PK: "MEMBERTERMS", GSI3SK: SOON }); // a partition of its own, apart from the holds
  });
});

describe("collectEvents", () => {
  const item = (id: string, hidden = false) => ({ eventId: id, hidden });
  const keep = (i: Record<string, unknown>) => !i.hidden;
  const base = { index: "GSI2" as const, keyCondition: "k", values: {}, forward: true, keep };

  it("keeps reading, asking only for the missing number of items, until the page is full", async () => {
    vi.mocked(ddb.send).mockClear();
    pages.queue = [
      { Items: [item("1"), item("2", true)], LastEvaluatedKey: { PK: "after2" } },
      { Items: [item("4")], LastEvaluatedKey: { PK: "after4" } },
    ];
    const r = await collectEvents({ ...base, limit: 2 });
    expect(r.items.map((i) => i.eventId)).toEqual(["1", "4"]);
    expect(r.nextKey).toEqual({ PK: "after4" });
    const limits = vi.mocked(ddb.send).mock.calls.map((c) => (c[0] as unknown as { input: { Limit: number } }).input.Limit);
    expect(limits).toEqual([2, 1]);
  });

  it("stops when the index ends and returns no next key", async () => {
    pages.queue = [{ Items: [item("1"), item("2", true)] }];
    const r = await collectEvents({ ...base, limit: 5 });
    expect(r.items.map((i) => i.eventId)).toEqual(["1"]);
    expect(r.nextKey).toBeUndefined();
  });

  it("gives up after 10 rounds and returns a cursor so the client can continue", async () => {
    pages.queue = Array.from({ length: 12 }, (_, n) => ({ Items: [item(String(n), true)], LastEvaluatedKey: { PK: `k${n}` } }));
    const r = await collectEvents({ ...base, limit: 2 });
    expect(r.items).toEqual([]);
    expect(r.nextKey).toEqual({ PK: "k9" });
  });
});

describe("toCard", () => {
  it("shows the viewer's from price, the stored soldOut flag and no description", () => {
    const ev = {
      eventId: "e1", orgId: "o1", title: "Hack Night", description: "long text", location: "Hall", startsAt: SOON, endsAt: SOON,
      visibility: "both", status: "published", soldOut: true,
      tierSummary: [{ tierId: "t1", name: "General", memberPriceCents: 300, nonMemberPriceCents: 800 }],
    };
    const member = toCard(ev, "Robotics", true, NOW);
    expect(member).toMatchObject({ fromPriceCents: 300, soldOut: true, orgName: "Robotics", earlyBirdActive: false });
    expect(toCard(ev, "Robotics", false, NOW).fromPriceCents).toBe(800);
    expect(member).not.toHaveProperty("description");
    expect(member.coverUrl).toBeNull();
  });

  it("a stored cover becomes its media URL", () => {
    process.env.MEDIA_URL = "https://d123.cloudfront.net";
    const ev = { eventId: "e1", orgId: "o1", visibility: "public", status: "published", tierSummary: [], coverKey: "media/abc" };
    expect(toCard(ev, "Robotics", false, NOW).coverUrl).toBe("https://d123.cloudfront.net/media/abc");
    delete process.env.MEDIA_URL;
  });
});
import { describe, expect, it, vi } from "vitest";
import { eventGsi1, eventGsi1Sk, holdGsi3, holdPk, termEndGsi3 } from "../../../src/lib/core/keys";
import { activeOrgIds, feeOf, isActiveMember, paidCurrentTerm, paidUntil, renewRefusal, termRunning, termToJoin } from "../../../src/lib/membership/membership";
import { decodeCursor, encodeCursor, parseListQuery } from "../../../src/lib/core/paging";
import { availableTickets, effectivePrice, lowestPrice } from "../../../src/lib/events/pricing";

// collectEvents reads through ddb.send: replace it with canned query pages.
const pages = vi.hoisted(() => ({ queue: [] as { Items: Record<string, unknown>[]; LastEvaluatedKey?: Record<string, unknown> }[] }));
vi.mock("../../../src/lib/core/db", () => ({
  TABLE: "test-table",
  ddb: { send: vi.fn(async () => pages.queue.shift()) },
}));
import { ddb } from "../../../src/lib/core/db";
import { collectEvents, loadActiveOrgIds, toCard } from "../../../src/lib/events/event-view";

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

describe("feeOf", () => {
  it("is the org's fee, or 0 when there is none", () => {
    expect(feeOf({ membershipFeeCents: 25000 })).toBe(25000);
    for (const o of [{}, { membershipFeeCents: null }, { membershipFeeCents: "x" }, { membershipFeeCents: 0 }]) expect(feeOf(o)).toBe(0);
  });
});

describe("paidCurrentTerm", () => {
  const org = (over: Record<string, unknown> = {}) => ({ membershipFeeCents: 25000, termId: "t2", ...over });
  const member = (over: Record<string, unknown> = {}) => ({ status: "approved", ...over });
  it("is true only for the org's current term id", () => {
    expect(paidCurrentTerm(member({ paidTermId: "t2" }), org())).toBe(true);
    expect(paidCurrentTerm(member({ paidTermId: "t1" }), org())).toBe(false);
    expect(paidCurrentTerm(member(), org({ termId: undefined }))).toBe(false);
  });
});

describe("isActiveMember / paidUntil / activeOrgIds / termToJoin / renewRefusal", () => {
  const open = { orgId: "f", status: "active" }; // free, no end date: no terms at all
  const freeTerm = { orgId: "f", status: "active", termId: "t2", membershipExpiresAt: SOON };
  const paid = { orgId: "p", status: "active", membershipFeeCents: 25000, termId: "t2", membershipExpiresAt: SOON };
  const approved = (over: Record<string, unknown> = {}) => ({ status: "approved", ...over });

  it("an org with no end date has no terms: every approved member counts", () => {
    expect(isActiveMember(approved(), open, NOW)).toBe(true);
    expect(isActiveMember(approved({ paidTermId: "old", joinedTermId: "old" }), open, NOW)).toBe(true);
  });
  it("a free term: only the members who JOINED it (approval or Renew), while it runs", () => {
    expect(isActiveMember(approved({ joinedTermId: "t2" }), freeTerm, NOW)).toBe(true);
    expect(isActiveMember(approved({ joinedTermId: "t1" }), freeTerm, NOW)).toBe(false); // last term's member: must renew
    expect(isActiveMember(approved(), freeTerm, NOW)).toBe(false);
    expect(isActiveMember(approved({ joinedTermId: "t2" }), { ...freeTerm, membershipExpiresAt: NOW }, NOW)).toBe(false); // ended
    expect(isActiveMember(approved({ joinedTermId: "t2" }), { ...freeTerm, membershipExpiresAt: LATER }, NOW)).toBe(false);
  });
  it("a term with a fee: joined AND paid", () => {
    expect(isActiveMember(approved({ joinedTermId: "t2", paidTermId: "t2" }), paid, NOW)).toBe(true);
    expect(isActiveMember(approved({ joinedTermId: "t2" }), paid, NOW)).toBe(false); // approved, awaiting payment
    expect(isActiveMember(approved({ joinedTermId: "t1", paidTermId: "t1" }), paid, NOW)).toBe(false); // last term's payer
    expect(isActiveMember(approved({ joinedTermId: "t2", paidTermId: "t2" }), { ...paid, membershipExpiresAt: NOW }, NOW)).toBe(false);
  });
  it("a fee dropped mid-term: everyone who joined this term counts; a fee added mid-term: only payers do", () => {
    expect(isActiveMember(approved({ joinedTermId: "t2" }), { ...paid, membershipFeeCents: 0 }, NOW)).toBe(true);
    expect(isActiveMember(approved({ joinedTermId: "t2" }), { ...freeTerm, membershipFeeCents: 25000 }, NOW)).toBe(false);
  });
  it("an org with an end date but no termId (set before terms) counts nobody until its date is saved again", () => {
    expect(isActiveMember(approved({ joinedTermId: "t2" }), { ...freeTerm, termId: undefined }, NOW)).toBe(false);
  });
  it("termRunning: no end date, or an end still ahead", () => {
    expect(termRunning({}, NOW)).toBe(true);
    expect(termRunning({ membershipExpiresAt: SOON }, NOW)).toBe(true);
    expect(termRunning({ membershipExpiresAt: NOW }, NOW)).toBe(false);
  });
  it("pending, rejected, a missing member or a missing org never count", () => {
    expect(isActiveMember({ status: "pending" }, open, NOW)).toBe(false);
    expect(isActiveMember({ status: "rejected" }, open, NOW)).toBe(false);
    expect(isActiveMember(undefined, open, NOW)).toBe(false);
    expect(isActiveMember(approved(), undefined, NOW)).toBe(false);
  });
  it("paidUntil is the current term's end for a member who paid for it, else null", () => {
    expect(paidUntil(approved({ paidTermId: "t2" }), paid)).toBe(SOON);
    expect(paidUntil(approved({ paidTermId: "t1" }), paid)).toBeNull();
    expect(paidUntil(approved({ paidTermId: "t2" }), { ...paid, membershipFeeCents: 0 })).toBeNull(); // free now: no paid-up date
    expect(paidUntil(approved(), undefined)).toBeNull();
  });
  it("lists the org ids of active memberships, each judged by its own org", () => {
    const items = [
      { orgId: "f", status: "approved" },
      { orgId: "p", status: "approved", joinedTermId: "t2", paidTermId: "t2" },
      { orgId: "q", status: "approved" }, // its org was not read
      { orgId: "f", status: "pending" },
    ];
    const orgs = new Map<string, Record<string, unknown>>([["f", open], ["p", paid]]);
    expect([...activeOrgIds(items, orgs, NOW)]).toEqual(["f", "p"]);
  });
  it("termToJoin: an approval joins the running term, and none when there is no term or it has ended", () => {
    expect(termToJoin(freeTerm, NOW)).toBe("t2");
    expect(termToJoin(paid, NOW)).toBe("t2");
    expect(termToJoin(open, NOW)).toBeUndefined();
    expect(termToJoin({ ...freeTerm, membershipExpiresAt: LATER }, NOW)).toBeUndefined();
    expect(termToJoin({ ...freeTerm, termId: undefined }, NOW)).toBeUndefined();
  });
  it("renewRefusal: Renew is for an approved member of a running FREE term they have not joined", () => {
    expect(renewRefusal(approved({ joinedTermId: "t1" }), freeTerm, NOW)).toBeNull();
    expect(renewRefusal(approved(), freeTerm, NOW)).toBeNull(); // approved before terms existed
    expect(renewRefusal(undefined, freeTerm, NOW)).toEqual({ status: 404, error: "You are not a member of this org" });
    expect(renewRefusal(approved(), undefined, NOW)).toMatchObject({ status: 404 });
    expect(renewRefusal(approved(), { ...freeTerm, status: "inactive" }, NOW)).toMatchObject({ status: 404 });
    expect(renewRefusal({ status: "pending" }, freeTerm, NOW)).toMatchObject({ status: 409, error: expect.stringContaining("not been approved") });
    expect(renewRefusal(approved(), paid, NOW)).toMatchObject({ status: 409, error: expect.stringContaining("pay it to renew") });
    expect(renewRefusal(approved(), open, NOW)).toMatchObject({ status: 409, error: expect.stringContaining("no open term") });
    expect(renewRefusal(approved(), { ...freeTerm, membershipExpiresAt: LATER }, NOW)).toMatchObject({ error: expect.stringContaining("no open term") });
    expect(renewRefusal(approved({ joinedTermId: "t2" }), freeTerm, NOW)).toMatchObject({ status: 409, error: expect.stringContaining("already a member") });
  });
});

describe("loadActiveOrgIds", () => {
  const send = ddb.send as unknown as ReturnType<typeof vi.fn>;
  it("no approved membership: one query and no org read", async () => {
    send.mockClear();
    pages.queue.push({ Items: [{ orgId: "a", status: "pending" }] });
    expect([...(await loadActiveOrgIds("u1", NOW))]).toEqual([]);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("reads the fee and term of the approved memberships' orgs in one BatchGet and judges each by its org", async () => {
    send.mockClear();
    pages.queue.push({ Items: [{ orgId: "f", status: "approved" }, { orgId: "p", status: "approved" }, { orgId: "x", status: "rejected" }] });
    pages.queue.push({ Responses: { "test-table": [{ orgId: "f" }, { orgId: "p", membershipFeeCents: 25000, termId: "t", membershipExpiresAt: SOON }] } } as never);
    expect([...(await loadActiveOrgIds("u1", NOW))]).toEqual(["f"]); // p charges a fee and u1 has not paid this term
    const batch = send.mock.calls[1]![0].input.RequestItems["test-table"];
    expect(batch.Keys).toEqual([{ PK: "ORG#f", SK: "META" }, { PK: "ORG#p", SK: "META" }]);
    expect(batch.ProjectionExpression).toBe("orgId, #fee, #term, #ends, #status");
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
    expect(termEndGsi3(SOON)).toEqual({ GSI3PK: "TERMENDS", GSI3SK: SOON }); // a partition of its own, apart from the holds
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

  it("accepts the visibility test as a promise, so the first query does not wait for it", async () => {
    pages.queue = [{ Items: [item("1"), item("2", true)] }];
    let settle: (k: typeof keep) => void = () => {};
    const later = new Promise<typeof keep>((resolve) => (settle = resolve));
    const running = collectEvents({ ...base, keep: later, limit: 5 });
    await Promise.resolve();
    expect(vi.mocked(ddb.send)).toHaveBeenCalled();
    settle(keep);
    expect((await running).items.map((i) => i.eventId)).toEqual(["1"]);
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
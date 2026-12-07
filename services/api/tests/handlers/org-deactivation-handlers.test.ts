import { beforeEach, describe, expect, it, vi } from "vitest";

// Deactivating and reactivating an org with set-org-status, and what an inactive org changes elsewhere, in publishing, the
// org list and My orgs, called as API Gateway would call them. DynamoDB, the permission check and the best effort name read
// are replaced. The real rules and item builders run.
const send = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
const readUserName = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/orgs/org-access", () => ({ requireOrgAccess }));
vi.mock("../../src/lib/account/user-name", () => ({ readUserName }));
import { handler as setOrgStatus } from "../../src/handlers/set-org-status";
import { handler as setEventStatus } from "../../src/handlers/set-event-status";
import { handler as listOrgs } from "../../src/handlers/list-orgs";
import { handler as myMemberships } from "../../src/handlers/my-memberships";

type Item = Record<string, unknown>;
type Res = { statusCode: number; body: string };
type Cmd = { constructor: { name: string }; input: Item };
const DEACTIVATE = "POST /orgs/{orgId}/deactivate";
const REACTIVATE = "POST /orgs/{orgId}/reactivate";
const call = (h: (e: never) => Promise<unknown>, p: { routeKey?: string; params?: Record<string, string>; body?: unknown; groups?: string }) =>
  h({
    routeKey: p.routeKey,
    pathParameters: p.params ?? { orgId: "o1" },
    body: p.body === undefined ? undefined : JSON.stringify(p.body),
    requestContext: { authorizer: { jwt: { claims: { sub: "admin1", ...(p.groups && { "cognito:groups": p.groups }) } } } },
  } as never) as Promise<Res>;
const asAdmin = (routeKey: string, body?: unknown) => call(setOrgStatus, { routeKey, body, groups: "[admin]" });
const bodyOf = (res: Res) => JSON.parse(res.body);
const canceled = (codes: string[]) => Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });

const FUTURE = "2031-01-10T10:00:00.000Z";
const PAST = "2020-01-10T10:00:00.000Z";
const REASON = "The org has closed.";

// A small fake table for set-org-status: the org, events by id, and the GSI1 list of the org's upcoming event ids.
// Transactions are recorded; `failWrites` makes the next writes throw (one entry per write, in order).
let org: Item | undefined;
let events: Record<string, Item>;
let upcoming: string[];
let writes: Item[][];
let failWrites: (Error | null)[];
const cmds = () => send.mock.calls.map((c) => c[0] as Cmd);

beforeEach(() => {
  org = { orgId: "o1", name: "Chess Club", status: "active" };
  events = {};
  upcoming = [];
  writes = [];
  failWrites = [];
  requireOrgAccess.mockReset();
  readUserName.mockReset().mockResolvedValue("Ada Admin");
  send.mockReset().mockImplementation(async (cmd: Cmd) => {
    const input = cmd.input;
    if (cmd.constructor.name === "GetCommand") {
      const key = input.Key as { PK: string; SK: string };
      if (key.PK.startsWith("ORG#")) return { Item: org };
      return { Item: events[key.PK.slice("EVENT#".length)] };
    }
    if (cmd.constructor.name === "QueryCommand") return { Items: upcoming.map((eventId) => ({ eventId })) };
    if (cmd.constructor.name === "TransactWriteCommand") {
      const fail = failWrites.shift();
      if (fail) throw fail;
      writes.push(input.TransactItems as Item[]);
      return {};
    }
    throw new Error(`unexpected ${cmd.constructor.name}`);
  });
});

const published = (eventId: string, over: Item = {}): Item => ({ eventId, orgId: "o1", title: `Event ${eventId}`, status: "published", startsAt: FUTURE, ...over });
const logPut = (items: Item[]) => (items.find((i) => String((i.Put as { Item: Item } | undefined)?.Item.PK ?? "").startsWith("ORGLOG#"))!.Put as { Item: Item }).Item;

describe("set-org-status: who may call it", () => {
  it("only the admin group (403 for anyone else, nothing read); a bad reason is 400; an unknown org 404", async () => {
    expect((await call(setOrgStatus, { routeKey: DEACTIVATE, body: { reason: REASON } })).statusCode).toBe(403);
    expect((await call(setOrgStatus, { routeKey: REACTIVATE })).statusCode).toBe(403);
    expect(send).not.toHaveBeenCalled();

    for (const body of [undefined, {}, { reason: " no " }, { reason: "x".repeat(501) }, { reason: REASON, extra: 1 }]) {
      expect((await asAdmin(DEACTIVATE, body)).statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(send).not.toHaveBeenCalled();

    org = undefined;
    expect((await asAdmin(DEACTIVATE, { reason: REASON })).statusCode).toBe(404);
    expect((await asAdmin(REACTIVATE)).statusCode).toBe(404);
    expect(writes).toHaveLength(0);
  });
});

describe("deactivate", () => {
  it("ONE transaction makes the org inactive with its log entry, THEN each upcoming published event is recalled with its own entry", async () => {
    events = {
      e1: published("e1"),
      e2: published("e2", { status: "draft" }),
      e3: published("e3", { status: "recalled" }),
      e4: published("e4", { orgId: "other" }), // the index said so, the event says otherwise: never touched
    };
    upcoming = ["e1", "e2", "e3", "e4"];
    const res = await asAdmin(DEACTIVATE, { reason: `  ${REASON}  ` });
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).toMatchObject({ orgId: "o1", status: "inactive", recalled: 1, failed: 0 });

    // The org first: nothing about the events is written before it.
    const [orgWrite, recall] = writes;
    expect(writes).toHaveLength(2);
    const orgUpdate = orgWrite![0]!.Update as Item;
    expect(orgUpdate.ConditionExpression).toBe("#status = :active");
    expect(orgUpdate.ExpressionAttributeValues).toMatchObject({ ":by": "admin1", ":reason": REASON });
    expect(logPut(orgWrite!)).toMatchObject({ action: "org.deactivated", actorId: "admin1", actorName: "Ada Admin", subject: "ORG", details: { reason: REASON } });
    expect(bodyOf(res).deactivatedAt).toBe(orgUpdate.ExpressionAttributeValues && (orgUpdate.ExpressionAttributeValues as Item)[":now"]);

    // e1: the existing recall, the event and the RECALL# job, and an event.recalled entry, with the reason the students read.
    const full = "Chess Club was deactivated: The org has closed.";
    const ev = recall![0]!.Update as Item;
    expect(ev.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(ev.ExpressionAttributeValues).toMatchObject({ ":reason": full, ":by": "admin1" });
    expect((recall![1]!.Put as { Item: Item }).Item).toMatchObject({ PK: "RECALL#e1", status: "pending" });
    expect(logPut(recall!)).toMatchObject({ action: "event.recalled", eventId: "e1", targetName: "Event e1", actorName: "Ada Admin", details: { reason: full } });

    // Every event was read again with a consistent read (the index may be behind).
    const eventReads = cmds().filter((c) => c.constructor.name === "GetCommand" && String((c.input.Key as Item).PK).startsWith("EVENT#"));
    expect(eventReads).toHaveLength(4);
    for (const r of eventReads) expect(r.input.ConsistentRead).toBe(true);
  });

  it("an event that has already started is not recalled (it runs to its end)", async () => {
    events = { e1: published("e1", { startsAt: PAST }) };
    upcoming = ["e1"]; // for example it started a moment after the query
    expect(bodyOf(await asAdmin(DEACTIVATE, { reason: REASON }))).toMatchObject({ recalled: 0, failed: 0 });
    expect(writes).toHaveLength(1); // the org only
  });

  it("calling it again on an inactive org writes nothing about the org and finishes the leftover recalls with the STORED reason", async () => {
    org = { orgId: "o1", name: "Chess Club", status: "inactive", deactivatedAt: "2030-01-01T00:00:00.000Z", deactivateReason: "First reason." };
    events = { e1: published("e1") };
    upcoming = ["e1"];
    const res = await asAdmin(DEACTIVATE, { reason: "A different reason" });
    expect(bodyOf(res)).toEqual({ orgId: "o1", status: "inactive", deactivatedAt: "2030-01-01T00:00:00.000Z", recalled: 1, failed: 0 });
    expect(writes).toHaveLength(1);
    expect((writes[0]![0]!.Update as { Key: Item }).Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(logPut(writes[0]!).details).toEqual({ reason: "Chess Club was deactivated: First reason." });
  });

  it("another admin deactivated it at the same moment: carries on like a second call; any other change: 409", async () => {
    failWrites = [canceled(["ConditionalCheckFailed", "None"])];
    const orgs = [org, { ...org, status: "inactive", deactivatedAt: "t0", deactivateReason: "Theirs." }];
    send.mockImplementation(async (cmd: Cmd) => {
      if (cmd.constructor.name === "GetCommand") return { Item: orgs.length > 1 ? orgs.shift() : orgs[0] };
      if (cmd.constructor.name === "QueryCommand") return { Items: [] };
      const fail = failWrites.shift();
      if (fail) throw fail;
      return {};
    });
    expect(bodyOf(await asAdmin(DEACTIVATE, { reason: REASON }))).toMatchObject({ status: "inactive", deactivatedAt: "t0", recalled: 0 });

    failWrites = [canceled(["ConditionalCheckFailed", "None"])];
    send.mockImplementation(async (cmd: Cmd) => {
      if (cmd.constructor.name === "GetCommand") return { Item: { orgId: "o1", name: "Chess Club", status: "active" } };
      const fail = failWrites.shift();
      if (fail) throw fail;
      return {};
    });
    const res = await asAdmin(DEACTIVATE, { reason: REASON });
    expect([res.statusCode, bodyOf(res).error]).toEqual([409, "The org changed while you were saving. Reload it and try again."]);
  });

  it("a recall that keeps conflicting is retried, then counted as failed (call again); a non-transaction error fails the request", async () => {
    events = { e1: published("e1"), e2: published("e2") };
    upcoming = ["e1"];
    failWrites = [null, canceled(["TransactionConflict", "None", "None"]), canceled(["TransactionConflict", "None", "None"])];
    expect(bodyOf(await asAdmin(DEACTIVATE, { reason: REASON }))).toMatchObject({ recalled: 1, failed: 0 });

    org = { orgId: "o1", name: "Chess Club", status: "inactive", deactivatedAt: "t0", deactivateReason: REASON };
    failWrites = Array.from({ length: 5 }, () => canceled(["TransactionConflict", "None", "None"]));
    expect(bodyOf(await asAdmin(DEACTIVATE, { reason: REASON }))).toMatchObject({ recalled: 0, failed: 1 });

    failWrites = [new Error("boom")];
    await expect(asAdmin(DEACTIVATE, { reason: REASON })).rejects.toThrow("boom");
  });

  it("reads every page of the org's upcoming events", async () => {
    events = { e1: published("e1"), e2: published("e2") };
    const pages = [{ Items: [{ eventId: "e1" }], LastEvaluatedKey: { PK: "k" } }, { Items: [{ eventId: "e2" }] }];
    const base = send.getMockImplementation()!;
    send.mockImplementation(async (cmd: Cmd) => (cmd.constructor.name === "QueryCommand" ? pages.shift() : base(cmd)));
    expect(bodyOf(await asAdmin(DEACTIVATE, { reason: REASON }))).toMatchObject({ recalled: 2 });
    const queries = cmds().filter((c) => c.constructor.name === "QueryCommand");
    expect(queries[1]!.input.ExclusiveStartKey).toEqual({ PK: "k" });
  });
});

describe("reactivate", () => {
  it("ONE transaction: active again, back on TERMENDS when it has an end date, with the org.reactivated entry", async () => {
    org = { orgId: "o1", name: "Chess Club", status: "inactive", membershipExpiresAt: "2031-05-31T15:59:00.000Z" };
    const res = await asAdmin(REACTIVATE);
    expect([res.statusCode, bodyOf(res)]).toEqual([200, { orgId: "o1", status: "active" }]);
    const [update, log] = writes[0]!;
    expect((update!.Update as Item).ConditionExpression).toBe("#status = :inactive");
    expect((update!.Update as Item).ExpressionAttributeValues).toMatchObject({ ":g3pk": "TERMENDS", ":g3sk": "2031-05-31T15:59:00.000Z" });
    expect((log!.Put as { Item: Item }).Item).toMatchObject({ action: "org.reactivated", actorId: "admin1", actorName: "Ada Admin", subject: "ORG" });
  });

  it("an active org: 409; the org changed between read and write: 409; the admin's name may be missing", async () => {
    let res = await asAdmin(REACTIVATE);
    expect([res.statusCode, bodyOf(res).error]).toEqual([409, "This org is already active"]);

    org = { orgId: "o1", status: "inactive" };
    failWrites = [canceled(["ConditionalCheckFailed", "None"])];
    res = await asAdmin(REACTIVATE);
    expect(res.statusCode).toBe(409);

    readUserName.mockResolvedValueOnce(undefined);
    expect((await asAdmin(REACTIVATE)).statusCode).toBe(200);
    const log = (writes[0]![1]!.Put as { Item: Item }).Item;
    expect(log).not.toHaveProperty("actorName");
    expect((writes[0]![0]!.Update as Item).ExpressionAttributeNames).not.toHaveProperty("#g3pk");
  });

  it("an unknown route key is 404", async () => {
    expect((await asAdmin("POST /orgs/{orgId}/other")).statusCode).toBe(404);
  });
});

describe("publishing carries the org check", () => {
  const draft = { Item: { eventId: "e1", orgId: "o1", title: "Open Day", status: "draft", startsAt: FUTURE, updatedAt: "u1" } };
  const publish = () => call(setEventStatus, { params: { orgId: "o1", eventId: "e1" }, body: { status: "published" } });

  it("item 1 of the publish transaction holds only while the org is not inactive; failing it answers 'This org is inactive'", async () => {
    requireOrgAccess.mockResolvedValue({ ok: true, access: { name: "Ben" } });
    send.mockReset().mockResolvedValueOnce(draft).mockResolvedValueOnce({});
    expect((await publish()).statusCode).toBe(200);
    const items = (cmds()[1]!.input.TransactItems as Item[]);
    expect(items[1]!.ConditionCheck).toMatchObject({ Key: { PK: "ORG#o1", SK: "META" }, ConditionExpression: "#status <> :inactive" });
    expect(String(((items[2]!.Put as { Item: Item }).Item.PK))).toBe("ORGLOG#o1");

    send.mockReset().mockResolvedValueOnce(draft).mockRejectedValueOnce(canceled(["None", "ConditionalCheckFailed", "None"]));
    let res = await publish();
    expect([res.statusCode, bodyOf(res).error]).toEqual([409, "This org is inactive"]);

    send.mockReset().mockResolvedValueOnce(draft).mockRejectedValueOnce(canceled(["ConditionalCheckFailed", "None", "None"]));
    res = await publish();
    expect([res.statusCode, bodyOf(res).error]).toEqual([409, "The event changed while you were editing it. Reload it and try again."]);
  });
});

describe("GET /orgs hides an inactive org from everyone but the admin and its members", () => {
  const orgsPage = { Items: [{ orgId: "o1", name: "Chess Club", status: "inactive", deactivatedAt: "t0", deactivateReason: REASON }, { orgId: "o2", name: "Debate", status: "active" }] };
  const ids = (res: Res) => (bodyOf(res).orgs as Item[]).map((o) => o.orgId);

  it("a student with no membership in it does not see it; one with any membership item does; the admin always does", async () => {
    send.mockReset().mockResolvedValueOnce(orgsPage).mockResolvedValueOnce({ Items: [] });
    expect(ids(await call(listOrgs, {}))).toEqual(["o2"]);

    send.mockReset().mockResolvedValueOnce(orgsPage).mockResolvedValueOnce({ Items: [{ orgId: "o1", status: "pending" }] });
    const member = await call(listOrgs, {});
    expect(ids(member)).toEqual(["o1", "o2"]);
    expect((bodyOf(member).orgs as Item[])[0]).toMatchObject({ status: "inactive", deactivatedAt: "t0", deactivateReason: REASON });
    expect((bodyOf(member).orgs as Item[])[1]).toMatchObject({ deactivatedAt: null, deactivateReason: null });

    send.mockReset().mockResolvedValueOnce(orgsPage);
    expect(ids(await call(listOrgs, { groups: "[admin]" }))).toEqual(["o1", "o2"]);
    expect(send).toHaveBeenCalledTimes(1); // the admin needs no membership lookup
  });

  it("with only active, open orgs no membership lookup is made", async () => {
    send.mockReset().mockResolvedValueOnce({ Items: [orgsPage.Items[1]] });
    expect(ids(await call(listOrgs, {}))).toEqual(["o2"]);
    expect(send).toHaveBeenCalledTimes(1);
  });
});

describe("GET /me/memberships in an inactive org", () => {
  it("says orgActive false, and the member is not active and can neither pay nor renew", async () => {
    send
      .mockReset()
      .mockResolvedValueOnce({ Items: [{ orgId: "o1", status: "approved", joinedTermId: "t1" }] })
      .mockResolvedValueOnce({ Item: { orgId: "o1", name: "Chess Club", status: "inactive", termId: "t1", membershipExpiresAt: FUTURE } });
    const [m] = bodyOf(await call(myMemberships, {})).memberships;
    expect(m).toMatchObject({ orgActive: false, active: false, canPay: false, canRenew: false });

    send
      .mockReset()
      .mockResolvedValueOnce({ Items: [{ orgId: "o1", status: "approved", joinedTermId: "t1" }] })
      .mockResolvedValueOnce({ Item: { orgId: "o1", name: "Chess Club", status: "active", termId: "t1", membershipExpiresAt: FUTURE } });
    expect(bodyOf(await call(myMemberships, {})).memberships[0]).toMatchObject({ orgActive: true, active: true });
  });
});

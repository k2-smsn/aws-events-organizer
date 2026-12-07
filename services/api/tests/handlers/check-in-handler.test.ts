import { beforeEach, describe, expect, it, vi } from "vitest";
import { signTicketCode } from "../../src/lib/tickets/qr-code";

// The handler is tested as API Gateway would call it: the table, the permission check and the secret store are replaced.
const send = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
const getSecret = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/orgs/org-access", () => ({ requireOrgAccess }));
vi.mock("../../src/lib/core/secrets", () => ({ getSecret }));
import { handler } from "../../src/handlers/check-in";

const KEY = "k".repeat(44);
const EVENT_ID = "5b1f8f0e-1111-4222-8333-444455556666";
const OTHER_EVENT_ID = "77777777-1111-4222-8333-444455556666";
const ORG_ID = "org-1";
const SCANNER = "scanner-sub";
const STUDENT = "9a7c2d10-aaaa-4bbb-8ccc-ddddeeeeffff";
const CREATED = "2030-06-01T08:00:00.123Z";
const HOUR = 3_600_000;
const iso = (plusMs: number) => new Date(Date.now() + plusMs).toISOString();

type Res = { statusCode: number; body: string };
const body = (res: Res) => JSON.parse(res.body) as Record<string, unknown>;
const codeFor = (over: { eventId?: string; userId?: string; createdAt?: string } = {}) =>
  signTicketCode(KEY, { eventId: over.eventId ?? EVENT_ID, userId: over.userId ?? STUDENT, createdAtMs: Date.parse(over.createdAt ?? CREATED) });
const call = (requestBody: unknown, eventId: string | null = EVENT_ID) =>
  handler({
    pathParameters: eventId === null ? {} : { eventId },
    body: typeof requestBody === "string" ? requestBody : JSON.stringify(requestBody),
    requestContext: { authorizer: { jwt: { claims: { sub: SCANNER } } } },
  } as never) as Promise<Res>;

const cancelled = () => Object.assign(new Error("Transaction cancelled"), { name: "TransactionCanceledException" });

// The "table": one event, one ticket, and what each transaction attempt does (default: it works).
let eventItem: Record<string, unknown> | undefined;
let ticketItem: Record<string, unknown> | undefined;
let outcomes: (Error | (() => void) | "ok")[];
let transactions: { TransactItems: { Update?: { Key: Record<string, string> }; ConditionCheck?: { Key: Record<string, string> } }[] }[];
let reads: string[];

beforeEach(() => {
  eventItem = { orgId: ORG_ID, status: "published", startsAt: iso(HOUR), endsAt: iso(25 * HOUR) };
  ticketItem = { status: "confirmed", tierId: "t1", createdAt: CREATED };
  outcomes = [];
  transactions = [];
  reads = [];
  send.mockReset().mockImplementation(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
    if (cmd.constructor.name === "GetCommand") {
      const key = cmd.input.Key as { SK: string };
      reads.push(key.SK);
      return { Item: key.SK === "META" ? eventItem : ticketItem };
    }
    if (cmd.constructor.name === "TransactWriteCommand") {
      transactions.push(cmd.input as (typeof transactions)[number]);
      const outcome = outcomes.shift() ?? "ok";
      if (outcome instanceof Error) throw outcome;
      if (typeof outcome === "function") outcome();
      return {};
    }
    throw new Error(`unexpected command ${cmd.constructor.name}`);
  });
  requireOrgAccess.mockReset().mockResolvedValue({ ok: true, access: {} });
  getSecret.mockReset().mockResolvedValue(KEY);
  process.env.QR_KEY_PARAM = "/org-events/dev/qr-signing-key";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("check-in handler: who may ask, and what is read first", () => {
  it("answers 400 without an event id and reads nothing", async () => {
    expect((await call({ code: codeFor() }, null)).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it("an unknown event is 404, before any permission check", async () => {
    eventItem = undefined;
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(404);
    expect(requireOrgAccess).not.toHaveBeenCalled();
  });

  it("checks the permission in the EVENT's org (never one from the request), accepting checkin OR manage", async () => {
    await call({ code: codeFor() });
    expect(requireOrgAccess).toHaveBeenCalledWith(ORG_ID, SCANNER, ["events.checkin", "events.manage"], { whileInactive: true });
  });

  it("a scanner who may not check in gets 403 forbidden, and nothing about the ticket or the code is looked at", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403 } });
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(403);
    expect(body(res)).toMatchObject({ result: "forbidden" });
    expect(reads).toEqual(["META"]); // only the event was read: no ticket
    expect(getSecret).not.toHaveBeenCalled();
    expect(transactions).toHaveLength(0);
  });
});

describe("check-in handler: the code", () => {
  it("a body that is not {code} is 400 invalid_code, and the secret is not read", async () => {
    for (const bad of ["not json", "{}", { code: 5 }, { code: "" }]) {
      const res = await call(bad);
      expect(res.statusCode, JSON.stringify(bad)).toBe(400);
      expect(body(res)).toMatchObject({ result: "invalid_code", error: "Not a valid code" });
    }
    expect(getSecret).not.toHaveBeenCalled();
  });

  it("text that is not our code, or has a bad signature, is 400 invalid_code (no ticket is read)", async () => {
    const good = codeFor();
    const flipped = `${good.slice(0, -1)}${good.endsWith("A") ? "B" : "A"}`;
    for (const code of ["hello", `${good}x`, flipped, good.replace("v1.", "v2.")]) {
      const res = await call({ code });
      expect(res.statusCode, code).toBe(400);
      expect(body(res)).toMatchObject({ result: "invalid_code" });
    }
    expect(reads).toEqual(["META", "META", "META", "META"]);
  });

  it("a code made with another key is invalid", async () => {
    getSecret.mockResolvedValueOnce("z".repeat(44));
    expect((await call({ code: codeFor() })).statusCode).toBe(400);
  });

  it("a good code for ANOTHER event is 409 wrong_event", async () => {
    const res = await call({ code: codeFor({ eventId: OTHER_EVENT_ID }) });
    expect(res.statusCode).toBe(409);
    expect(body(res)).toMatchObject({ result: "wrong_event", error: "This ticket is for a different event" });
    expect(transactions).toHaveLength(0);
  });

  it("answers 500, not a guess, when the signing key cannot be read (or is too short)", async () => {
    getSecret.mockRejectedValueOnce(new Error("no such parameter"));
    expect((await call({ code: codeFor() })).statusCode).toBe(500);
    getSecret.mockResolvedValueOnce("tiny");
    expect((await call({ code: codeFor() })).statusCode).toBe(500);
    expect(transactions).toHaveLength(0);
  });
});

describe("check-in handler: the check-in itself", () => {
  it("a good scan checks the ticket in with ONE transaction on the right ticket, tier and event", async () => {
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(200);
    const answer = body(res);
    expect(answer.result).toBe("ok");
    expect(Number.isNaN(Date.parse(answer.checkedInAt as string))).toBe(false);
    expect(transactions).toHaveLength(1);
    const items = transactions[0]!.TransactItems;
    expect(items[0]!.Update!.Key).toEqual({ PK: `EVENT#${EVENT_ID}`, SK: `TICKET#${STUDENT}` });
    expect(items[1]!.Update!.Key).toEqual({ PK: `EVENT#${EVENT_ID}`, SK: "TIER#t1" });
    expect(items[2]!.ConditionCheck!.Key).toEqual({ PK: `EVENT#${EVENT_ID}`, SK: "META" });
    expect(JSON.stringify(items[0])).toContain(SCANNER); // checkedInBy is the scanner, from the verified token
  });

  it("a ticket that is not a real ticket is 409 not_valid: none, cancelled, refund_pending, or the old code of a re-bought ticket", async () => {
    const expected = { result: "not_valid", error: "Not a valid ticket" };
    ticketItem = undefined;
    expect(body(await call({ code: codeFor() }))).toMatchObject(expected);
    for (const status of ["cancelled", "refund_pending", "refunded", "held"]) {
      ticketItem = { status, tierId: "t1", createdAt: CREATED };
      const res = await call({ code: codeFor() });
      expect(res.statusCode, status).toBe(409);
      expect(body(res), status).toMatchObject(expected);
    }
    ticketItem = { status: "confirmed", tierId: "t1", createdAt: "2030-06-02T08:00:00.000Z" }; // re-bought later
    expect(body(await call({ code: codeFor() }))).toMatchObject(expected);
    expect(transactions).toHaveLength(0);
  });

  it("a recalled or unpublished event is 409 not_valid even while the ticket still reads confirmed", async () => {
    eventItem = { ...eventItem, status: "recalled" };
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(409);
    expect(body(res)).toMatchObject({ result: "not_valid" });
    expect(transactions).toHaveLength(0);
  });

  it("a ticket already checked in is 409 already_used with the time of the first check-in, and no write is tried", async () => {
    ticketItem = { ...ticketItem, checkedInAt: "2030-06-15T11:30:00.000Z", checkedInBy: "someone" };
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(409);
    expect(body(res)).toEqual({ result: "already_used", error: "This ticket was already used", checkedInAt: "2030-06-15T11:30:00.000Z" });
    expect(transactions).toHaveLength(0);
  });

  it("outside the window is 409 outside_window: too early, and after the end", async () => {
    eventItem = { ...eventItem, startsAt: iso(4 * HOUR), endsAt: iso(8 * HOUR) };
    let res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(409);
    expect(body(res)).toMatchObject({ result: "outside_window", error: "Check-in opens 3 hours before the event starts" });
    eventItem = { ...eventItem, startsAt: iso(-8 * HOUR), endsAt: iso(-HOUR) };
    res = await call({ code: codeFor() });
    expect(body(res)).toMatchObject({ result: "outside_window", error: "Check-in is closed: the event has ended" });
    expect(transactions).toHaveLength(0);
  });
});

describe("check-in handler: how often the table is read", () => {
  it("a normal scan reads the event once and the ticket once; a retry (after a cancelled transaction) reads both again", async () => {
    await call({ code: codeFor() });
    expect(reads).toEqual(["META", `TICKET#${STUDENT}`]);
    reads.length = 0;
    outcomes.push(cancelled(), "ok");
    await call({ code: codeFor() });
    expect(reads).toEqual(["META", `TICKET#${STUDENT}`, `TICKET#${STUDENT}`, "META"]);
  });
});

describe("check-in handler: two scanners at the same instant", () => {
  it("the loser's transaction is cancelled; it reads again and answers already_used (with the winner's time), never ok", async () => {
    outcomes.push(() => {
      // Between the loser's read and its write, the other scanner's check-in landed.
      ticketItem = { ...ticketItem, checkedInAt: "2030-06-15T12:00:01.000Z", checkedInBy: "other" };
      throw cancelled();
    });
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(409);
    expect(body(res)).toEqual({ result: "already_used", error: "This ticket was already used", checkedInAt: "2030-06-15T12:00:01.000Z" });
    expect(transactions).toHaveLength(1);
  });

  it("a conflict that clears on its own is retried and then succeeds, once", async () => {
    outcomes.push(cancelled(), "ok");
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(200);
    expect(transactions).toHaveLength(2);
  });

  it("a recall that lands between the read and the write makes the scan not_valid", async () => {
    outcomes.push(() => {
      eventItem = { ...eventItem, status: "recalled" };
      throw cancelled();
    });
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(409);
    expect(body(res)).toMatchObject({ result: "not_valid" });
  });

  it("gives up with 503 after 8 cancelled attempts, never claiming success", async () => {
    for (let i = 0; i < 8; i++) outcomes.push(cancelled());
    const res = await call({ code: codeFor() });
    expect(res.statusCode).toBe(503);
    expect(transactions).toHaveLength(8);
  });

  it("an error that is not a cancelled transaction is not swallowed", async () => {
    outcomes.push(Object.assign(new Error("bad expression"), { name: "ValidationException" }));
    await expect(call({ code: codeFor() })).rejects.toThrow("bad expression");
  });
});

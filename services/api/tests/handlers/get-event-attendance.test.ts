import { beforeEach, describe, expect, it, vi } from "vitest";

// Step 15: GET /orgs/{orgId}/events/{eventId}/attendance, called as API Gateway would call it. DynamoDB and the permission
// check are replaced.
const send = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/orgs/org-access", () => ({ requireOrgAccess }));
import { handler } from "../../src/handlers/get-event-attendance";
import { TABLE } from "../../src/lib/core/db";

type Res = { statusCode: number; body: string };
type Cmd = { constructor: { name: string }; input: Record<string, any> };
const call = (qs?: Record<string, string>, path: Record<string, string> = { orgId: "o1", eventId: "e1" }) =>
  handler({
    pathParameters: path,
    queryStringParameters: qs,
    requestContext: { authorizer: { jwt: { claims: { sub: "ben" } } } },
  } as never) as Promise<Res>;
const sent = (kind: string) => send.mock.calls.map((c) => c[0] as Cmd).filter((c) => c.constructor.name === kind);

const tier = { PK: "EVENT#e1", SK: "TIER#t1", tierId: "t1", name: "General", capacity: 30, taken: 2, sold: 1, checkedIn: 1 };
const danTicket = { PK: "EVENT#e1", SK: "TICKET#dan", userId: "dan", tierId: "t1", status: "confirmed", pricePaidCents: 0, checkedInAt: "2030-01-01T10:02:00.000Z" };

// Answers by command: the event META, the tiers query, the tickets query, the profile BatchGet.
const answer = (over: { event?: Record<string, unknown> | null; tickets?: () => unknown; batch?: () => unknown } = {}) =>
  send.mockImplementation(async (cmd: Cmd) => {
    switch (cmd.constructor.name) {
      case "GetCommand":
        return over.event === null ? {} : { Item: over.event ?? { PK: "EVENT#e1", SK: "META", orgId: "o1" } };
      case "QueryCommand":
        return cmd.input.ExpressionAttributeValues[":tier"] ? { Items: [tier] } : (over.tickets ? over.tickets() : { Items: [danTicket], LastEvaluatedKey: { PK: "EVENT#e1", SK: "TICKET#dan" } });
      case "BatchGetCommand":
        return over.batch ? over.batch() : { Responses: { [TABLE]: [{ userId: "dan", name: "Dan Santos" }] } };
    }
    throw new Error(`unexpected ${cmd.constructor.name}`);
  });

beforeEach(() => {
  send.mockReset();
  requireOrgAccess.mockReset();
  requireOrgAccess.mockResolvedValue({ ok: true, access: { approved: true, roleId: "director", isDirector: true, permissions: [] } });
  answer();
});

describe("get-event-attendance", () => {
  it("Ben (dashboard.view) gets the counts and Dan as a checked-in holder", async () => {
    const res = await call();
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.totals).toEqual({ capacity: 30, sold: 1, held: 1, checkedIn: 1 });
    expect(body.tiers).toEqual([{ tierId: "t1", name: "General", capacity: 30, sold: 1, held: 1, checkedIn: 1 }]);
    expect(body.holders).toEqual([{ name: "Dan Santos", tierId: "t1", tierName: "General", status: "confirmed", pricePaidCents: 0, checkedInAt: "2030-01-01T10:02:00.000Z", cancelledAt: null }]);
    expect(typeof body.nextCursor).toBe("string");
    expect(requireOrgAccess).toHaveBeenCalledWith("o1", "ben", "dashboard.view", { whileInactive: true });
    expect(sent("GetCommand")[0].input).toMatchObject({ Key: { PK: "EVENT#e1", SK: "META" }, ConsistentRead: true });
    expect(sent("BatchGetCommand")[0].input.RequestItems[TABLE].Keys).toEqual([{ PK: "USER#dan", SK: "PROFILE" }]);
  });

  it("without dashboard.view: 403 and nothing is read", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    expect((await call()).statusCode).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });

  it("an event of another org, or no event: 404", async () => {
    answer({ event: { PK: "EVENT#e1", SK: "META", orgId: "o2" } });
    expect((await call()).statusCode).toBe(404);
    answer({ event: null });
    expect((await call()).statusCode).toBe(404);
  });

  it("no tickets: no name read, empty list, no cursor", async () => {
    answer({ tickets: () => ({ Items: [] }) });
    const body = JSON.parse((await call()).body);
    expect(body.holders).toEqual([]);
    expect(body.nextCursor).toBeNull();
    expect(sent("BatchGetCommand")).toHaveLength(0);
  });

  it("?all=true asks for cancelled and refunded too; ?cursor continues; bad values are a 400 before any read", async () => {
    const cursor = Buffer.from(JSON.stringify({ PK: "EVENT#e1", SK: "TICKET#dan" })).toString("base64url");
    expect((await call({ all: "true", cursor })).statusCode).toBe(200);
    const ticketQuery = sent("QueryCommand").find((c) => c.input.ExpressionAttributeValues[":ticket"])!;
    expect(Object.values(ticketQuery.input.ExpressionAttributeValues)).toContain("refunded");
    expect(ticketQuery.input.ExclusiveStartKey).toEqual({ PK: "EVENT#e1", SK: "TICKET#dan" });
    send.mockClear();
    expect((await call({ all: "yes" })).statusCode).toBe(400);
    expect((await call({ cursor: "nope" })).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it("a cursor DynamoDB refuses (another event's) is a 400, not a 500", async () => {
    answer({
      tickets: () => {
        throw Object.assign(new Error("The provided starting key is invalid"), { name: "ValidationException" });
      },
    });
    const cursor = Buffer.from(JSON.stringify({ PK: "EVENT#e2", SK: "TICKET#x" })).toString("base64url");
    expect((await call({ cursor })).statusCode).toBe(400);
  });

  it("names: unprocessed keys are asked once more; a failed read still answers, with 'Name not available'", async () => {
    const batch = vi
      .fn()
      .mockResolvedValueOnce({ Responses: { [TABLE]: [] }, UnprocessedKeys: { [TABLE]: { Keys: [{ PK: "USER#dan", SK: "PROFILE" }] } } })
      .mockResolvedValueOnce({ Responses: { [TABLE]: [{ userId: "dan", name: "Dan Santos" }] } });
    answer({ batch });
    expect(JSON.parse((await call()).body).holders[0].name).toBe("Dan Santos");
    expect(batch).toHaveBeenCalledTimes(2);

    vi.spyOn(console, "error").mockImplementationOnce(() => {});
    answer({ batch: vi.fn().mockRejectedValueOnce(new Error("throttled")) });
    const res = await call();
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).holders[0].name).toBe("Name not available");
  });
});

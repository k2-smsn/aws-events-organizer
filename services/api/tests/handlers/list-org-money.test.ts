import { beforeEach, describe, expect, it, vi } from "vitest";

// Step 12k: GET /orgs/{orgId}/money, called as API Gateway would call it. DynamoDB and the permission check are replaced.
const send = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/orgs/org-access", () => ({ requireOrgAccess }));
import { handler } from "../../src/handlers/list-org-money";
import { PERMISSIONS } from "../../src/lib/orgs/permissions";

type Res = { statusCode: number; body: string };
const call = (qs?: Record<string, string>, groups?: string) =>
  handler({
    pathParameters: { orgId: "o1" },
    queryStringParameters: qs,
    requestContext: { authorizer: { jwt: { claims: { sub: "ben", ...(groups && { "cognito:groups": groups }) } } } },
  } as never) as Promise<Res>;
const byKind = (kind: string) => send.mock.calls.map((c) => c[0]).find((c) => c.constructor.name === kind)!;

const line = {
  PK: "ORGMONEY#o1",
  SK: "LINE#2030-01-01T00:10:00.000Z-1a2b3c4d",
  id: "2030-01-01T00:10:00.000Z-1a2b3c4d",
  orgId: "o1",
  flow: "out",
  amountCents: 15000,
  purpose: "ticket",
  paymentId: "p1",
  userId: "u1",
  userName: "Dan Santos",
  eventId: "e1",
  eventTitle: "Open Lab",
  reason: "student_cancel",
  createdAt: "2030-01-01T00:10:00.000Z",
};

beforeEach(() => {
  send.mockReset();
  requireOrgAccess.mockReset();
  requireOrgAccess.mockResolvedValue({ ok: true, access: { approved: true, roleId: "director", isDirector: true, permissions: [] } });
  send.mockImplementation(async (cmd: { constructor: { name: string } }) =>
    cmd.constructor.name === "GetCommand" ? { Item: { inCents: 40000, outCents: 15000 } } : { Items: [line], LastEvaluatedKey: { PK: line.PK, SK: line.SK } }
  );
});

describe("list-org-money", () => {
  it("an officer gets the totals and a page of lines, newest first", async () => {
    const res = await call();
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.totals).toEqual({ inCents: 40000, outCents: 15000, netCents: 25000 });
    expect(body.lines).toEqual([
      { id: line.id, at: line.createdAt, flow: "out", amountCents: 15000, purpose: "ticket", userName: "Dan Santos", eventId: "e1", eventTitle: "Open Lab", reason: "student_cancel" },
    ]);
    expect(typeof body.nextCursor).toBe("string");
    expect(byKind("GetCommand").input).toMatchObject({ Key: { PK: "ORGMONEY#o1", SK: "TOTALS" }, ConsistentRead: true });
    expect(byKind("QueryCommand").input).toMatchObject({ ExpressionAttributeValues: { ":pk": "ORGMONEY#o1", ":line": "LINE#" }, ScanIndexForward: false, Limit: 20 });
  });

  it("officers only: ANY permission passes (the Director or any role), read allowed while the org is inactive", async () => {
    await call();
    expect(requireOrgAccess).toHaveBeenCalledWith("o1", "ben", PERMISSIONS, { whileInactive: true });
  });

  it("a plain member (no permission), a stranger or the global admin without a role is refused, and nothing is read", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    expect((await call(undefined, "[admin]")).statusCode).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });

  it("an org with no payment yet: zero totals, no lines, no cursor", async () => {
    send.mockImplementation(async (cmd: { constructor: { name: string } }) => (cmd.constructor.name === "GetCommand" ? {} : { Items: [] }));
    const body = JSON.parse((await call()).body);
    expect(body).toEqual({ totals: { inCents: 0, outCents: 0, netCents: 0 }, lines: [], nextCursor: null });
  });

  it("pages with ?limit and ?cursor; a bad limit or cursor is a 400", async () => {
    const cursor = Buffer.from(JSON.stringify({ PK: "ORGMONEY#o1", SK: "LINE#x" })).toString("base64url");
    expect((await call({ limit: "5", cursor })).statusCode).toBe(200);
    expect(byKind("QueryCommand").input).toMatchObject({ Limit: 5, ExclusiveStartKey: { PK: "ORGMONEY#o1", SK: "LINE#x" } });
    expect((await call({ limit: "0" })).statusCode).toBe(400);
    expect((await call({ cursor: "nope" })).statusCode).toBe(400);
  });

  it("a cursor DynamoDB refuses (another org's) is a 400, not a 500", async () => {
    send.mockImplementation(async (cmd: { constructor: { name: string } }) => {
      if (cmd.constructor.name === "GetCommand") return {};
      throw Object.assign(new Error("The provided starting key is invalid"), { name: "ValidationException" });
    });
    const cursor = Buffer.from(JSON.stringify({ PK: "ORGMONEY#o2", SK: "LINE#x" })).toString("base64url");
    expect((await call({ cursor })).statusCode).toBe(400);
  });
});

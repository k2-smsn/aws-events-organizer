import { beforeEach, describe, expect, it, vi } from "vitest";

// 12e: GET /me/payments, called as API Gateway would call it. DynamoDB is replaced (the query and the two name batches).
const send = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
import { handler } from "../../src/handlers/list-my-payments";
import { encodeCursor } from "../../src/lib/core/paging";

const call = async (query?: Record<string, string>) =>
  (await handler({ queryStringParameters: query, requestContext: { authorizer: { jwt: { claims: { sub: "ana" } } } } } as never)) as { statusCode: number; body: string };
const bodyOf = (res: { body: string }) => JSON.parse(res.body);
const SOON = new Date(Date.now() + 5 * 86_400_000).toISOString();

const ticket = { paymentId: "p1", eventId: "e1", orgId: "o1", userId: "ana", amountCents: 15000, currency: "PHP", status: "refunded", paidAt: "2030-12-01T00:00:00.000Z", refundedAt: "2030-12-02T00:00:00.000Z", GSI3SK: "x#p1" };
const fee = { paymentId: "p2", purpose: "membership", orgId: "o2", userId: "ana", amountCents: 25000, currency: "PHP", status: "paid", paidAt: "2030-12-05T00:00:00.000Z", refundableUntil: SOON, GSI3SK: "y#p2" };

// Each command answers by its kind: the history query, then the BatchGets (events and orgs, in either order).
const answer = (items: Record<string, unknown>[], lastKey?: Record<string, unknown>) =>
  send.mockImplementation(async (cmd: { constructor: { name: string }; input: Record<string, unknown> }) => {
    if (cmd.constructor.name === "QueryCommand") return { Items: items, ...(lastKey && { LastEvaluatedKey: lastKey }) };
    const [table, request] = Object.entries(cmd.input.RequestItems as Record<string, { Keys: { PK: string }[] }>)[0]!;
    if (request.Keys[0]?.PK.startsWith("EVENT#")) return { Responses: { [table]: [{ eventId: "e1", title: "Gala" }] } };
    return { Responses: { [table]: [{ orgId: "o2", name: "Chess Club" }] } };
  });

beforeEach(() => {
  send.mockReset();
});

describe("GET /me/payments", () => {
  it("lists the caller's payments newest first, each with its event or org name, and a fee inside its window as refundable", async () => {
    answer([fee, ticket]);
    const res = await call();
    expect(res.statusCode).toBe(200);
    const { payments, nextCursor } = bodyOf(res);
    expect(nextCursor).toBeNull();
    expect(payments).toEqual([
      expect.objectContaining({ paymentId: "p2", kind: "membership", title: "Chess Club", status: "paid", canRefund: true, refundableUntil: SOON }),
      expect.objectContaining({ paymentId: "p1", kind: "ticket", title: "Gala", status: "refunded", canRefund: false, eventId: "e1" }),
    ]);
    const query = send.mock.calls.find((c) => c[0].constructor.name === "QueryCommand")![0].input;
    expect(query).toMatchObject({ IndexName: "GSI3", ExpressionAttributeValues: { ":pk": "MYPAY#ana" }, ScanIndexForward: false, Limit: 20 });
  });
  it("an empty history needs no name reads", async () => {
    answer([]);
    expect(bodyOf(await call())).toEqual({ payments: [], nextCursor: null });
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("pages: ?limit is passed on, a nextCursor comes back, and that cursor continues", async () => {
    const last = { PK: "PAYMENT#p2", SK: "META", GSI3PK: "MYPAY#ana", GSI3SK: "y#p2" };
    answer([fee], last);
    const first = bodyOf(await call({ limit: "1" }));
    expect(first.nextCursor).toBe(encodeCursor(last));
    answer([ticket]);
    expect((await call({ limit: "1", cursor: first.nextCursor })).statusCode).toBe(200);
    const query = send.mock.calls.filter((c) => c[0].constructor.name === "QueryCommand").at(-1)![0].input;
    expect(query.ExclusiveStartKey).toEqual(last);
  });
  it("400 for a bad limit, a malformed cursor, or a cursor into someone else's history (nothing is read)", async () => {
    expect((await call({ limit: "0" })).statusCode).toBe(400);
    expect((await call({ cursor: "garbage" })).statusCode).toBe(400);
    const bens = encodeCursor({ PK: "PAYMENT#p9", SK: "META", GSI3PK: "MYPAY#ben", GSI3SK: "z" });
    expect((await call({ cursor: bens })).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
});

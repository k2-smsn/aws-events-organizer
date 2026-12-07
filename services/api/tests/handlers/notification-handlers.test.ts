import { beforeEach, describe, expect, it, vi } from "vitest";

// The handlers are tested as API Gateway would call them: the table is replaced, the real error helpers are kept.
const send = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
import { handler as listHandler } from "../../src/handlers/list-my-notifications";
import { handler as markHandler } from "../../src/handlers/mark-notifications-read";
import { decodeCursor, encodeCursor } from "../../src/lib/core/paging";

const USER_ID = "9a7c2d10-aaaa-4bbb-8ccc-ddddeeeeffff";
const ID1 = "2030-01-02T00:00:00.000Z-aaaaaaaa";
const ID2 = "2030-01-01T00:00:00.000Z-bbbbbbbb";

type Res = { statusCode: number; body: string };
const ctx = { authorizer: { jwt: { claims: { sub: USER_ID } } } };
const list = (qs?: Record<string, string>) => listHandler({ queryStringParameters: qs, requestContext: ctx } as never) as Promise<Res>;
const mark = (body: unknown) => markHandler({ body: typeof body === "string" ? body : JSON.stringify(body), requestContext: ctx } as never) as Promise<Res>;
const note = (id: string, extra: Record<string, unknown> = {}) => ({
  PK: `USER#${USER_ID}`,
  SK: `NOTIF#${id}`,
  id,
  kind: "ticket_confirmed",
  title: "Ticket confirmed",
  body: "Your ticket is confirmed.",
  eventId: "e1",
  createdAt: id.slice(0, 24),
  ttl: 1,
  ...extra,
});
const condFailed = () => Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
const kinds = () => send.mock.calls.map((c) => (c[0] as { constructor: { name: string } }).constructor.name);

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("list-my-notifications", () => {
  it("returns the caller's notes newest first, with the unread count of the page", async () => {
    send.mockResolvedValueOnce({ Items: [note(ID1), note(ID2, { readAt: "2030-01-03T00:00:00.000Z" })] });
    const res = await list();
    expect(res.statusCode).toBe(200);
    const body = JSON.parse(res.body);
    expect(body.unreadCount).toBe(1);
    expect(body.nextCursor).toBeNull();
    expect(body.notifications.map((n: { id: string; readAt: string | null }) => [n.id, n.readAt])).toEqual([[ID1, null], [ID2, "2030-01-03T00:00:00.000Z"]]);
    expect(body.notifications[0]).not.toHaveProperty("PK");
    expect(body.notifications[0]).not.toHaveProperty("ttl");
    const q = send.mock.calls[0]![0].input;
    expect(q.ExpressionAttributeValues).toEqual({ ":pk": `USER#${USER_ID}`, ":prefix": "NOTIF#" });
    expect(q.Limit).toBe(20);
  });

  it("an empty inbox is an empty list", async () => {
    send.mockResolvedValueOnce({});
    expect(JSON.parse((await list()).body)).toEqual({ notifications: [], unreadCount: 0, nextCursor: null });
  });

  it("passes ?limit on, and turns LastEvaluatedKey into a cursor that continues the next call", async () => {
    const last = { PK: `USER#${USER_ID}`, SK: `NOTIF#${ID1}` };
    send.mockResolvedValueOnce({ Items: [note(ID1)], LastEvaluatedKey: last });
    const first = JSON.parse((await list({ limit: "1" })).body);
    expect(send.mock.calls[0]![0].input.Limit).toBe(1);
    expect(decodeCursor(first.nextCursor, ["PK", "SK"])).toEqual(last);
    send.mockResolvedValueOnce({ Items: [note(ID2)] });
    await list({ cursor: first.nextCursor });
    expect(send.mock.calls[1]![0].input.ExclusiveStartKey).toEqual(last);
  });

  it("refuses a bad limit or a malformed cursor before reading anything", async () => {
    expect((await list({ limit: "0" })).statusCode).toBe(400);
    expect((await list({ limit: "51" })).statusCode).toBe(400);
    expect((await list({ cursor: "garbage" })).statusCode).toBe(400);
    expect((await list({ cursor: encodeCursor({ PK: "x" }) })).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it("a cursor that DynamoDB rejects (someone else's partition) is a 400, other failures are thrown", async () => {
    send.mockRejectedValueOnce(Object.assign(new Error("bad key"), { name: "ValidationException" }));
    expect(await list({ cursor: encodeCursor({ PK: "USER#other", SK: "NOTIF#x" }) })).toMatchObject({ statusCode: 400, body: JSON.stringify({ error: "cursor: invalid" }) });
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(list()).rejects.toThrow("throttled");
  });
});

describe("mark-notifications-read: one note", () => {
  it("sets readAt on the caller's own note", async () => {
    send.mockResolvedValueOnce({});
    const res = await mark({ id: ID1 });
    expect(res).toMatchObject({ statusCode: 200, body: JSON.stringify({ marked: 1 }) });
    const u = send.mock.calls[0]![0].input;
    expect(u.Key).toEqual({ PK: `USER#${USER_ID}`, SK: `NOTIF#${ID1}` });
    expect(u.ExpressionAttributeValues[":now"]).toMatch(/^\d{4}-\d\d-\d\dT/);
  });
  it("a note that does not exist (or expired) is 404", async () => {
    send.mockRejectedValueOnce(condFailed());
    expect((await mark({ id: ID1 })).statusCode).toBe(404);
  });
  it("another failure is thrown", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(mark({ id: ID1 })).rejects.toThrow("throttled");
  });
  it("a bad body is 400 and touches nothing", async () => {
    for (const body of ["{bad", "{}", { id: "nope" }, { all: false }, { id: ID1, all: true }]) expect((await mark(body)).statusCode, JSON.stringify(body)).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("mark-notifications-read: all", () => {
  it("reads the newest 50 notes and marks only the unread ones", async () => {
    send.mockResolvedValueOnce({ Items: [note(ID1), note(ID2, { readAt: "2030-01-03T00:00:00.000Z" })] }).mockResolvedValueOnce({});
    const res = await mark({ all: true });
    expect(res).toMatchObject({ statusCode: 200, body: JSON.stringify({ marked: 1 }) });
    expect(kinds()).toEqual(["QueryCommand", "UpdateCommand"]);
    expect(send.mock.calls[0]![0].input.Limit).toBe(50);
    expect(send.mock.calls[1]![0].input.Key.SK).toBe(`NOTIF#${ID1}`);
  });
  it("nothing unread, nothing written", async () => {
    send.mockResolvedValueOnce({ Items: [note(ID1, { readAt: "x" })] });
    expect(JSON.parse((await mark({ all: true })).body)).toEqual({ marked: 0 });
    send.mockResolvedValueOnce({});
    expect(JSON.parse((await mark({ all: true })).body)).toEqual({ marked: 0 });
    expect(kinds()).toEqual(["QueryCommand", "QueryCommand"]);
  });
  it("a note that expired in between is skipped, not an error", async () => {
    send.mockResolvedValueOnce({ Items: [note(ID1), note(ID2)] }).mockRejectedValueOnce(condFailed()).mockResolvedValueOnce({});
    expect(JSON.parse((await mark({ all: true })).body)).toEqual({ marked: 1 });
  });
  it("another failure is thrown", async () => {
    send.mockResolvedValueOnce({ Items: [note(ID1)] }).mockRejectedValueOnce(new Error("throttled"));
    await expect(mark({ all: true })).rejects.toThrow("throttled");
  });
});

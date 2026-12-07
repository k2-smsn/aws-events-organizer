import { beforeEach, describe, expect, it, vi } from "vitest";
import { verifyTicketCode } from "../../src/lib/tickets/qr-code";

// The handler is tested as API Gateway would call it: the table and the secret store are replaced.
const send = vi.hoisted(() => vi.fn());
const getSecret = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/core/secrets", () => ({ getSecret }));
import { handler } from "../../src/handlers/get-ticket-qr";

const KEY = "k".repeat(44);
const EVENT_ID = "5b1f8f0e-1111-4222-8333-444455556666";
const USER_ID = "9a7c2d10-aaaa-4bbb-8ccc-ddddeeeeffff";
const CREATED = "2030-06-15T12:00:00.123Z";

type Res = { statusCode: number; body: string };
const call = (eventId: string | null = EVENT_ID) =>
  handler({ pathParameters: eventId === null ? {} : { eventId }, requestContext: { authorizer: { jwt: { claims: { sub: USER_ID } } } } } as never) as Promise<Res>;

// The handler reads the ticket and the event, in that order.
const tableHolds = (ticket: Record<string, unknown> | undefined, event: Record<string, unknown> | undefined) => {
  send.mockReset().mockResolvedValueOnce({ Item: ticket }).mockResolvedValueOnce({ Item: event });
};

beforeEach(() => {
  send.mockReset();
  getSecret.mockReset().mockResolvedValue(KEY);
  process.env.QR_KEY_PARAM = "/org-events/dev/qr-signing-key";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("get-ticket-qr handler", () => {
  it("answers 400 without an event id and reads nothing", async () => {
    expect((await call(null)).statusCode).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it("returns a code that verifies and names exactly this ticket", async () => {
    tableHolds({ status: "confirmed", createdAt: CREATED }, { status: "published" });
    const res = await call();
    expect(res.statusCode).toBe(200);
    const { code } = JSON.parse(res.body) as { code: string };
    expect(verifyTicketCode(KEY, code)).toEqual({ eventId: EVENT_ID, userId: USER_ID, createdAtMs: Date.parse(CREATED) });
    expect(getSecret).toHaveBeenCalledWith("/org-events/dev/qr-signing-key");
  });

  it("reads the caller's own ticket (the caller's id is in the key) with consistent reads", async () => {
    tableHolds({ status: "confirmed", createdAt: CREATED }, { status: "published" });
    await call();
    const inputs = send.mock.calls.map((c) => (c[0] as { input: Record<string, unknown> }).input);
    expect(inputs[0]).toMatchObject({ Key: { PK: `EVENT#${EVENT_ID}`, SK: `TICKET#${USER_ID}` }, ConsistentRead: true });
    expect(inputs[1]).toMatchObject({ Key: { PK: `EVENT#${EVENT_ID}`, SK: "META" }, ConsistentRead: true });
  });

  it("no ticket = 404, and the secret is never read", async () => {
    tableHolds(undefined, { status: "published" });
    expect((await call()).statusCode).toBe(404);
    expect(getSecret).not.toHaveBeenCalled();
  });

  it("a refund_pending ticket and a recalled event = 409, and the secret is never read", async () => {
    tableHolds({ status: "refund_pending", createdAt: CREATED }, { status: "published" });
    expect((await call()).statusCode).toBe(409);
    tableHolds({ status: "confirmed", createdAt: CREATED }, { status: "recalled" });
    expect((await call()).statusCode).toBe(409);
    expect(getSecret).not.toHaveBeenCalled();
  });

  it("answers 500 with a plain message when the key cannot be read, and shows no code", async () => {
    tableHolds({ status: "confirmed", createdAt: CREATED }, { status: "published" });
    getSecret.mockRejectedValueOnce(new Error("no such parameter"));
    const res = await call();
    expect(res.statusCode).toBe(500);
    expect(JSON.parse(res.body)).toEqual({ error: "QR codes are not available right now" });
  });

  it("answers 500 when the stored key is too short to be ours", async () => {
    tableHolds({ status: "confirmed", createdAt: CREATED }, { status: "published" });
    getSecret.mockResolvedValueOnce("tiny");
    expect((await call()).statusCode).toBe(500);
  });
});

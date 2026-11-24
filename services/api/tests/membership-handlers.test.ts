import { beforeEach, describe, expect, it, vi } from "vitest";

// The three handlers that changed for membership fees, called as API Gateway would call them. DynamoDB, the permission check
// and the refund queue are replaced.
const send = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
const enqueueRefunds = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/db")>()),
  ddb: { send },
}));
vi.mock("../src/lib/org-access", () => ({ requireOrgAccess }));
vi.mock("../src/lib/refund-queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/refund-queue")>()),
  enqueueRefunds,
}));
import { handler as decide } from "../src/handlers/decide-membership";
import { handler as refund } from "../src/handlers/refund-membership";
import { handler as updateOrg } from "../src/handlers/update-org";

type Handler = (event: never) => Promise<{ statusCode?: number; body?: string }>;
const call = async (handler: Handler, params: Record<string, string>, body?: unknown) =>
  (await handler({
    pathParameters: params,
    body: body === undefined ? undefined : JSON.stringify(body),
    requestContext: { authorizer: { jwt: { claims: { sub: "officer1" } } } },
  } as never)) as { statusCode: number; body: string };
const cmd = (n: number) => send.mock.calls[n]![0];
const canceled = () => Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "ConditionalCheckFailed" }, { Code: "None" }] });
const condFailed = () => Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
const FUTURE = new Date(Date.now() + 90 * 86_400_000).toISOString();

beforeEach(() => {
  send.mockReset();
  enqueueRefunds.mockReset().mockResolvedValue([]);
  requireOrgAccess.mockReset().mockResolvedValue({ ok: true, access: {} });
  process.env.REFUND_QUEUE_URL = "https://sqs/queue";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("decide-membership: approving into an org with a fee", () => {
  it("a fee org's new member awaits payment (expiresAt = the approval time)", async () => {
    send.mockResolvedValueOnce({ Item: { membershipFeeCents: 25000 } }).mockResolvedValueOnce({});
    const res = await call(decide, { orgId: "o1", userId: "u1" }, { status: "approved" });
    expect(res.statusCode).toBe(200);
    const update = cmd(1).input;
    expect(update.UpdateExpression).toContain("expiresAt = :expires");
    expect(update.ExpressionAttributeValues[":expires"]).toBe(update.ExpressionAttributeValues[":now"]);
  });
  it("a free org's member never expires", async () => {
    send.mockResolvedValueOnce({ Item: { membershipFeeCents: 0 } }).mockResolvedValueOnce({});
    await call(decide, { orgId: "o1", userId: "u1" }, { status: "approved" });
    expect(cmd(1).input.UpdateExpression).not.toContain("expiresAt");
  });
  it("rejecting needs no look at the org", async () => {
    send.mockResolvedValueOnce({});
    await call(decide, { orgId: "o1", userId: "u1" }, { status: "rejected" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(cmd(0).input.UpdateExpression).not.toContain("expiresAt");
  });
  it("an application already decided is a 409", async () => {
    send.mockResolvedValueOnce({ Item: {} }).mockRejectedValueOnce(condFailed());
    expect((await call(decide, { orgId: "o1", userId: "u1" }, { status: "approved" })).statusCode).toBe(409);
  });
});

describe("update-org: the fee and the term end", () => {
  const org = (over: Record<string, unknown> = {}) => ({ Item: { name: "Chess Club", ...over } });
  const ok = () => send.mockResolvedValueOnce(org()).mockResolvedValueOnce({});

  it("sets a fee together with an end date", async () => {
    ok();
    const res = await call(updateOrg, { orgId: "o1" }, { membershipFeeCents: 25000, membershipExpiresAt: FUTURE });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ membershipFeeCents: 25000, membershipExpiresAt: FUTURE });
    const update = cmd(1).input.TransactItems[0].Update;
    expect(update.UpdateExpression).toContain("membershipFeeCents = :fee");
    expect(update.ExpressionAttributeValues).toMatchObject({ ":fee": 25000, ":ends": FUTURE });
  });
  it("a fee without an end date is refused, a fee below the minimum too, a past end date too", async () => {
    send.mockResolvedValue(org());
    expect((await call(updateOrg, { orgId: "o1" }, { membershipFeeCents: 25000 })).statusCode).toBe(400);
    expect((await call(updateOrg, { orgId: "o1" }, { membershipFeeCents: 500, membershipExpiresAt: FUTURE })).statusCode).toBe(400);
    expect((await call(updateOrg, { orgId: "o1" }, { membershipFeeCents: 25000, membershipExpiresAt: "2020-01-01T00:00:00Z" })).statusCode).toBe(400);
    expect((await call(updateOrg, { orgId: "o1" }, { membershipFeeCents: 1.5 })).statusCode).toBe(400);
  });
  it("the end date alone is checked against the stored fee", async () => {
    send.mockResolvedValueOnce(org({ membershipFeeCents: 25000, membershipExpiresAt: FUTURE }));
    const res = await call(updateOrg, { orgId: "o1" }, { membershipExpiresAt: null });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body).error).toContain("required");
  });
  it("a fee of null (or 0) makes the org free", async () => {
    send.mockResolvedValueOnce(org({ membershipFeeCents: 25000, membershipExpiresAt: FUTURE })).mockResolvedValueOnce({});
    const res = await call(updateOrg, { orgId: "o1" }, { membershipFeeCents: null });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).membershipFeeCents).toBeNull();
    expect(cmd(1).input.TransactItems[0].Update.ExpressionAttributeValues[":fee"]).toBe(0);
  });
  it("editing something else works even after the term has ended", async () => {
    send.mockResolvedValueOnce(org({ membershipFeeCents: 25000, membershipExpiresAt: "2020-01-01T00:00:00.000Z" })).mockResolvedValueOnce({});
    expect((await call(updateOrg, { orgId: "o1" }, { description: "New text" })).statusCode).toBe(200);
  });
});

describe("refund-membership", () => {
  const member = (over: Record<string, unknown> = {}) => ({ Item: { lastPaymentId: "p1", ...over } });

  it("flags the fee payment, queues it at once and answers refund_requested", async () => {
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce({});
    const res = await call(refund, { orgId: "o1", userId: "u1" });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ status: "refund_requested" });
    expect(cmd(1).input.TransactItems).toHaveLength(2);
    expect(enqueueRefunds).toHaveBeenCalledWith("https://sqs/queue", ["p1"]);
    expect(requireOrgAccess).toHaveBeenCalledWith("o1", "officer1", "members.review");
  });
  it("is refused without the permission", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    expect((await call(refund, { orgId: "o1", userId: "u1" })).statusCode).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });
  it("404 for an unknown member, 409 when there is no fee or a refund was already asked for", async () => {
    send.mockResolvedValueOnce({});
    expect((await call(refund, { orgId: "o1", userId: "u1" })).statusCode).toBe(404);
    send.mockResolvedValueOnce(member({ lastPaymentId: undefined }));
    expect((await call(refund, { orgId: "o1", userId: "u1" })).statusCode).toBe(409);
    send.mockResolvedValueOnce(member({ refundRequestedAt: "2030-01-01T00:00:00Z" }));
    expect((await call(refund, { orgId: "o1", userId: "u1" })).statusCode).toBe(409);
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("a fee that changed meanwhile (the transaction is cancelled) is a 409 and nothing is queued", async () => {
    send.mockResolvedValueOnce(member()).mockRejectedValueOnce(canceled());
    expect((await call(refund, { orgId: "o1", userId: "u1" })).statusCode).toBe(409);
    expect(enqueueRefunds).not.toHaveBeenCalled();
  });
  it("a queue that fails does not fail the request: the sweeper queues it", async () => {
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce({});
    enqueueRefunds.mockRejectedValueOnce(new Error("sqs down"));
    expect((await call(refund, { orgId: "o1", userId: "u1" })).statusCode).toBe(200);
  });
});

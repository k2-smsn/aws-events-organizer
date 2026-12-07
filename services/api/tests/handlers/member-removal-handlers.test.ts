import { beforeEach, describe, expect, it, vi } from "vitest";

// Step 12c: removing a member, applying again afterwards, and the officers' list of removed members, called as API Gateway
// would call them. DynamoDB, the permission check, the best-effort org name and the refund queue are replaced.
const send = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
const getOrgAccess = vi.hoisted(() => vi.fn());
const readOrgName = vi.hoisted(() => vi.fn());
const enqueueRefunds = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/orgs/org-access", () => ({ requireOrgAccess, getOrgAccess }));
vi.mock("../../src/lib/orgs/org-name", () => ({ readOrgName }));
vi.mock("../../src/lib/payments/refund-queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/payments/refund-queue")>()),
  enqueueRefunds,
}));
import { handler as removeMember } from "../../src/handlers/remove-member";
import { handler as apply } from "../../src/handlers/apply-to-org";
import { handler as listMembers } from "../../src/handlers/list-members";

type Handler = (event: never) => Promise<{ statusCode?: number; body?: string }>;
const call = async (handler: Handler, params: Record<string, string>, query?: Record<string, string>) =>
  (await handler({
    pathParameters: params,
    queryStringParameters: query,
    requestContext: { authorizer: { jwt: { claims: { sub: "ben" } } } },
  } as never)) as { statusCode: number; body: string };
const cmd = (n: number) => send.mock.calls[n]![0];
const bodyOf = (res: { body: string }) => JSON.parse(res.body);
const canceled = (codes: string[]) =>
  Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const OFFICER = { ok: true, access: { name: "Ben Cruz", isDirector: false } };
const DIRECTOR = { ok: true, access: { name: "Dina Director", isDirector: true } };
const P = { orgId: "o1", userId: "ana" };

beforeEach(() => {
  send.mockReset();
  requireOrgAccess.mockReset().mockResolvedValue(OFFICER);
  getOrgAccess.mockReset();
  readOrgName.mockReset().mockResolvedValue("Chess Club");
  enqueueRefunds.mockReset().mockResolvedValue([]);
  process.env.REFUND_QUEUE_URL = "https://sqs/queue";
});

describe("remove-member", () => {
  const member = (extra: Record<string, unknown> = {}) => ({ Item: { name: "Ana Reyes", status: "approved", ...extra } });

  it("an officer removes a plain member: member, note and log entry in ONE transaction", async () => {
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce({});
    const res = await call(removeMember, P);
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).toEqual({ orgId: "o1", userId: "ana", status: "removed", feeRefunded: false });
    expect(requireOrgAccess).toHaveBeenCalledWith("o1", "ben", "members.review");
    expect(cmd(0).input).toMatchObject({ Key: { PK: "ORG#o1", SK: "MEMBER#ana" }, ConsistentRead: true });
    const [m, note, log] = cmd(1).input.TransactItems;
    expect(m.Update.ExpressionAttributeValues).toMatchObject({ ":removed": "removed", ":by": "ben" });
    expect(m.Update.ConditionExpression).toBe("#s = :approved AND attribute_not_exists(#role)");
    expect(note.Put.Item).toMatchObject({ PK: "USER#ana", kind: "membership_removed", title: "Membership removed", body: "You were removed from Chess Club." });
    expect(log.Put.Item).toMatchObject({ PK: "ORGLOG#o1", action: "member.removed", actorId: "ben", actorName: "Ben Cruz", userId: "ana", targetName: "Ana Reyes", subject: "MEMBER#ana" });
    expect(log.Put.Item).not.toHaveProperty("details");
    expect(enqueueRefunds).not.toHaveBeenCalled();
  });
  describe("12e: the fee and its 28-day window", () => {
    const SOON = new Date(Date.now() + 5 * 86_400_000).toISOString();
    const fee = (over: Record<string, unknown> = {}) => ({ Item: { paymentId: "p1", purpose: "membership", status: "paid", amountCents: 25000, refundableUntil: SOON, ...over } });

    it("removed inside the window: the fee is refunded in the same transaction, the note says so, the log keeps it, the refund is queued", async () => {
      send.mockResolvedValueOnce(member({ lastPaymentId: "p1" })).mockResolvedValueOnce(fee()).mockResolvedValueOnce({});
      const res = await call(removeMember, P);
      expect(res.statusCode).toBe(200);
      expect(bodyOf(res).feeRefunded).toBe(true);
      expect(cmd(1).input).toMatchObject({ Key: { PK: "PAYMENT#p1", SK: "META" }, ConsistentRead: true });
      const [m, note, pay, log] = cmd(2).input.TransactItems;
      expect(m.Update.ConditionExpression).toBe("#s = :approved AND attribute_not_exists(#role) AND #last = :paymentId AND attribute_not_exists(#requested)");
      expect(note.Put.Item.body).toBe("You were removed from Chess Club. Your membership fee of PHP 250.00 will be refunded.");
      expect(pay.Update.Key).toEqual({ PK: "PAYMENT#p1", SK: "META" });
      expect(pay.Update.ExpressionAttributeValues).toMatchObject({ ":reason": "member_removed", ":kind": "membership" });
      expect(log.Put.Item.details).toEqual({ refundedPaymentId: "p1", refundCents: 25000 });
      expect(enqueueRefunds).toHaveBeenCalledWith("https://sqs/queue", ["p1"]);
    });
    it("after the window, a fee from before 12e, or a refund already asked for: removed without a refund", async () => {
      for (const [m, f] of [
        [member({ lastPaymentId: "p1" }), fee({ refundableUntil: "2020-01-01T00:00:00.000Z" })],
        [member({ lastPaymentId: "p1" }), fee({ refundableUntil: undefined })],
        [member({ lastPaymentId: "p1", refundRequestedAt: "x" }), fee({ status: "needs_refund" })],
      ]) {
        send.mockReset();
        send.mockResolvedValueOnce(m).mockResolvedValueOnce(f).mockResolvedValueOnce({});
        const res = await call(removeMember, P);
        expect([res.statusCode, bodyOf(res).feeRefunded]).toEqual([200, false]);
        expect(cmd(2).input.TransactItems).toHaveLength(3); // member, note, log
      }
      expect(enqueueRefunds).not.toHaveBeenCalled();
    });
    it("a window that closes between the read and the write (the payment condition fails) is a 409, nothing queued", async () => {
      send.mockResolvedValueOnce(member({ lastPaymentId: "p1" })).mockResolvedValueOnce(fee()).mockRejectedValueOnce(canceled(["None", "None", "ConditionalCheckFailed", "None"]));
      expect((await call(removeMember, P)).statusCode).toBe(409);
      expect(enqueueRefunds).not.toHaveBeenCalled();
    });
    it("a queue that fails does not fail the removal: the sweeper queues it", async () => {
      enqueueRefunds.mockRejectedValueOnce(new Error("sqs down"));
      vi.spyOn(console, "error").mockImplementation(() => {});
      send.mockResolvedValueOnce(member({ lastPaymentId: "p1" })).mockResolvedValueOnce(fee()).mockResolvedValueOnce({});
      expect((await call(removeMember, P)).statusCode).toBe(200);
    });
  });
  it("the Director removes a member who holds a custom role; the write re-checks that role and the log keeps it", async () => {
    requireOrgAccess.mockResolvedValueOnce(DIRECTOR);
    send.mockResolvedValueOnce(member({ roleId: "r1" })).mockResolvedValueOnce({});
    expect((await call(removeMember, P)).statusCode).toBe(200);
    const [m, , log] = cmd(1).input.TransactItems;
    expect(m.Update.ConditionExpression).toBe("#s = :approved AND #role = :role");
    expect(m.Update.ExpressionAttributeValues[":role"]).toBe("r1");
    expect(log.Put.Item.details).toEqual({ roleId: "r1" });
  });
  it("an officer who is not the Director may not remove a member who holds a role (403, nothing written)", async () => {
    send.mockResolvedValueOnce(member({ roleId: "r1" }));
    expect((await call(removeMember, P)).statusCode).toBe(403);
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("refusals: no permission 403, unknown member 404, the Director 409, not approved 409", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    expect((await call(removeMember, P)).statusCode).toBe(403);
    expect(send).not.toHaveBeenCalled();

    send.mockResolvedValueOnce({});
    expect((await call(removeMember, P)).statusCode).toBe(404);

    requireOrgAccess.mockResolvedValueOnce(DIRECTOR);
    send.mockResolvedValueOnce(member({ roleId: "director" }));
    const director = await call(removeMember, P);
    expect([director.statusCode, bodyOf(director).error]).toEqual([409, "The Director cannot be removed"]);

    for (const status of ["pending", "rejected", "removed"]) {
      send.mockResolvedValueOnce(member({ status }));
      const res = await call(removeMember, P);
      expect([res.statusCode, bodyOf(res).error], status).toEqual([409, "Only approved members can be removed"]);
    }
    expect(send).toHaveBeenCalledTimes(5); // reads only, never a write
  });
  it("still works when the org name cannot be read: the note says 'the org'", async () => {
    readOrgName.mockResolvedValueOnce(undefined);
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce({});
    expect((await call(removeMember, P)).statusCode).toBe(200);
    expect(cmd(1).input.TransactItems[1].Put.Item.body).toBe("You were removed from the org.");
  });
  it("a member who changed between the read and the write is a 409; any other failure is thrown", async () => {
    send.mockResolvedValueOnce(member()).mockRejectedValueOnce(canceled(["ConditionalCheckFailed", "None", "None"]));
    expect((await call(removeMember, P)).statusCode).toBe(409);
    send.mockResolvedValueOnce(member()).mockRejectedValueOnce(canceled(["None", "None", "TransactionConflict"]));
    await expect(call(removeMember, P)).rejects.toThrow("canceled");
  });
});

describe("apply-to-org after a removal", () => {
  const ORG = { Item: { status: "active", name: "Chess Club" } };
  const PROFILE = { Item: { name: "Ana Reyes", email: "ana@example.com" } };
  const P1 = { orgId: "o1" };
  const asAna = async () =>
    (await apply({ pathParameters: P1, requestContext: { authorizer: { jwt: { claims: { sub: "ana" } } } } } as never)) as { statusCode: number; body: string };

  it("a removed member applies again: the fee link is kept, the term fields go, the write needs the item unchanged", async () => {
    const removed = { status: "removed", lastPaymentId: "p1", refundRequestedAt: "2030-01-01T00:00:00.000Z", joinedTermId: "t1", paidTermId: "t1" };
    send.mockResolvedValueOnce(ORG).mockResolvedValueOnce(PROFILE).mockResolvedValueOnce({ Item: removed }).mockResolvedValueOnce({});
    const res = await asAna();
    expect(res.statusCode).toBe(201);
    expect(bodyOf(res)).toMatchObject({ orgId: "o1", status: "pending" });
    expect(cmd(2).input).toMatchObject({ Key: { PK: "ORG#o1", SK: "MEMBER#ana" }, ConsistentRead: true });
    const put = cmd(3).input;
    expect(put.Item).toMatchObject({ status: "pending", name: "Ana Reyes", lastPaymentId: "p1", refundRequestedAt: "2030-01-01T00:00:00.000Z" });
    expect(put.Item).not.toHaveProperty("joinedTermId");
    expect(put.Item).not.toHaveProperty("paidTermId");
    expect(put.ConditionExpression).toBe("#s = :old AND #last = :last AND #requested = :requested");
    expect(put.ExpressionAttributeValues[":old"]).toBe("removed");
  });
  it("a first application needs no old item; a rejected one may apply again too", async () => {
    send.mockResolvedValueOnce(ORG).mockResolvedValueOnce(PROFILE).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    expect((await asAna()).statusCode).toBe(201);
    expect(cmd(3).input.ConditionExpression).toBe("attribute_not_exists(PK)");

    send.mockResolvedValueOnce(ORG).mockResolvedValueOnce(PROFILE).mockResolvedValueOnce({ Item: { status: "rejected" } }).mockResolvedValueOnce({});
    expect((await asAna()).statusCode).toBe(201);
    expect(cmd(7).input.ExpressionAttributeValues[":old"]).toBe("rejected");
  });
  it("a pending or approved member is refused before any write", async () => {
    for (const status of ["pending", "approved"]) {
      send.mockReset();
      send.mockResolvedValueOnce(ORG).mockResolvedValueOnce(PROFILE).mockResolvedValueOnce({ Item: { status } });
      expect((await asAna()).statusCode, status).toBe(409);
      expect(send, status).toHaveBeenCalledTimes(3);
    }
  });
  it("a change between the read and the write is a 409 (a refund finished, or a double click)", async () => {
    const failed = Object.assign(new Error("failed"), { name: "ConditionalCheckFailedException" });
    send.mockResolvedValueOnce(ORG).mockResolvedValueOnce(PROFILE).mockResolvedValueOnce({ Item: { status: "removed", lastPaymentId: "p1" } }).mockRejectedValueOnce(failed);
    const changed = await asAna();
    expect([changed.statusCode, bodyOf(changed).error]).toEqual([409, "Your membership changed while applying; please reload"]);
    send.mockResolvedValueOnce(ORG).mockResolvedValueOnce(PROFILE).mockResolvedValueOnce({}).mockRejectedValueOnce(failed);
    const twice = await asAna();
    expect([twice.statusCode, bodyOf(twice).error]).toEqual([409, "You already have a pending or approved membership for this org"]);
  });
});

describe("list-members ?status=removed", () => {
  const items = [
    { SK: "META", name: "Chess Club" },
    { SK: "MEMBER#ana", userId: "ana", name: "Ana Reyes", email: "a@x", status: "removed", appliedAt: "1", decidedAt: "2", removedAt: "3", lastPaymentId: "p1" },
    { SK: "MEMBER#cid", userId: "cid", name: "Cid", email: "c@x", status: "approved", appliedAt: "1" },
  ];

  it("officers see removed members with when they were removed, and whether a fee refund is still on its way", async () => {
    getOrgAccess.mockResolvedValueOnce({ approved: true, permissions: ["members.review"] });
    send.mockResolvedValueOnce({ Items: items });
    const res = await call(listMembers, { orgId: "o1" }, { status: "removed" });
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res).members).toEqual([expect.objectContaining({ userId: "ana", status: "removed", removedAt: "3", refundRequested: false, roleId: null })]);
    expect(bodyOf(res).members[0]).not.toHaveProperty("canRefundFee");
  });
  it("a plain member's roster leaves removed members out, and may not ask for them", async () => {
    getOrgAccess.mockResolvedValueOnce({ approved: true, permissions: [] });
    send.mockResolvedValueOnce({ Items: items });
    expect(bodyOf(await call(listMembers, { orgId: "o1" })).members.map((m: { userId: string }) => m.userId)).toEqual(["cid"]);
    getOrgAccess.mockResolvedValueOnce({ approved: true, permissions: [] });
    expect((await call(listMembers, { orgId: "o1" }, { status: "removed" })).statusCode).toBe(403);
  });
});

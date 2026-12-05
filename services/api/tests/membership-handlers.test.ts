import { beforeEach, describe, expect, it, vi } from "vitest";

// The handlers that changed for membership fees and terms, called as API Gateway would call them. DynamoDB, the permission check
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
import { handler as renew } from "../src/handlers/renew-membership";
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
const FUTURE = new Date(Date.now() + 90 * 86_400_000).toISOString();

beforeEach(() => {
  send.mockReset();
  enqueueRefunds.mockReset().mockResolvedValue([]);
  requireOrgAccess.mockReset().mockResolvedValue({ ok: true, access: { name: "Ben Cruz" } });
  process.env.REFUND_QUEUE_URL = "https://sqs/queue";
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("decide-membership: approving into an org with a fee", () => {
  // The first read is the applicant's name, for the activity log entry.
  const APPLICANT = { Item: { name: "Ana Reyes" } };

  it("a fee org's new member awaits payment (no paid term yet), and the note says to pay", async () => {
    send.mockResolvedValueOnce(APPLICANT).mockResolvedValueOnce({ Item: { name: "Robotics Club", membershipFeeCents: 25000 } }).mockResolvedValueOnce({});
    const res = await call(decide, { orgId: "o1", userId: "u1" }, { status: "approved" });
    expect(res.statusCode).toBe(200);
    const [update, note, log] = cmd(2).input.TransactItems;
    expect(update.Update.UpdateExpression).toBe("SET #s = :new, decidedAt = :now, decidedBy = :by");
    expect(log.Put.Item).toMatchObject({ PK: "ORGLOG#o1", action: "member.approved", actorId: "officer1", actorName: "Ben Cruz", userId: "u1", targetName: "Ana Reyes", subject: "MEMBER#u1" });
    expect(note.Put.Item).toMatchObject({
      PK: "USER#u1",
      kind: "membership_approved",
      body: "Your application to Robotics Club was approved. Pay the membership fee to become an active member.",
      orgId: "o1",
    });
  });
  it("an approval while a term runs joins that term", async () => {
    send.mockResolvedValueOnce(APPLICANT).mockResolvedValueOnce({ Item: { name: "Robotics Club", termId: "t2", membershipExpiresAt: FUTURE } }).mockResolvedValueOnce({});
    await call(decide, { orgId: "o1", userId: "u1" }, { status: "approved" });
    const update = cmd(2).input.TransactItems[0].Update;
    expect(update.UpdateExpression).toBe("SET #s = :new, decidedAt = :now, decidedBy = :by, #joined = :termId");
    expect(update.ExpressionAttributeValues[":termId"]).toBe("t2");
  });
  it("a free org's member is active at once, and the note has no fee wording", async () => {
    send.mockResolvedValueOnce(APPLICANT).mockResolvedValueOnce({ Item: { name: "Robotics Club", membershipFeeCents: 0 } }).mockResolvedValueOnce({});
    await call(decide, { orgId: "o1", userId: "u1" }, { status: "approved" });
    const [update, note] = cmd(2).input.TransactItems;
    expect(update.Update.UpdateExpression).not.toContain("expiresAt");
    expect(note.Put.Item.body).toBe("Your application to Robotics Club was approved.");
  });
  it("rejecting reads only the org's name (best effort) and writes the decision with its note", async () => {
    send.mockResolvedValueOnce(APPLICANT).mockResolvedValueOnce({ Item: { name: "Robotics Club" } }).mockResolvedValueOnce({});
    expect((await call(decide, { orgId: "o1", userId: "u1" }, { status: "rejected" })).statusCode).toBe(200);
    expect(send).toHaveBeenCalledTimes(3);
    expect(cmd(1).input.ProjectionExpression).toBe("#name");
    const [update, note] = cmd(2).input.TransactItems;
    expect(update.Update.UpdateExpression).not.toContain("expiresAt");
    expect(update.Update.ExpressionAttributeValues[":new"]).toBe("rejected");
    expect(note.Put.Item).toMatchObject({ PK: "USER#u1", kind: "membership_rejected", body: "Your application to Robotics Club was not approved." });
    expect(cmd(2).input.TransactItems[2].Put.Item).toMatchObject({ action: "member.rejected", targetName: "Ana Reyes" });
  });
  it("a rejection still goes through when the org's name cannot be read: the note says 'the org'", async () => {
    send.mockResolvedValueOnce(APPLICANT).mockRejectedValueOnce(new Error("throttled")).mockResolvedValueOnce({});
    expect((await call(decide, { orgId: "o1", userId: "u1" }, { status: "rejected" })).statusCode).toBe(200);
    expect(cmd(2).input.TransactItems[1].Put.Item.body).toBe("Your application to the org was not approved.");
  });
  it("an application already decided is a 409 and no note is written", async () => {
    send.mockResolvedValueOnce(APPLICANT).mockResolvedValueOnce({ Item: {} }).mockRejectedValueOnce(canceled());
    expect((await call(decide, { orgId: "o1", userId: "u1" }, { status: "approved" })).statusCode).toBe(409);
  });
  it("any other failure of the transaction is thrown, not a 409", async () => {
    const other = Object.assign(new Error("conflict"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "None" }, { Code: "TransactionConflict" }] });
    send.mockResolvedValueOnce(APPLICANT).mockResolvedValueOnce({ Item: {} }).mockRejectedValueOnce(other);
    await expect(call(decide, { orgId: "o1", userId: "u1" }, { status: "approved" })).rejects.toThrow("conflict");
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
  it("editing something else works even after the term has ended, and leaves the term alone", async () => {
    send.mockResolvedValueOnce(org({ membershipFeeCents: 25000, membershipExpiresAt: "2020-01-01T00:00:00.000Z" })).mockResolvedValueOnce({});
    expect((await call(updateOrg, { orgId: "o1" }, { description: "New text" })).statusCode).toBe(200);
    const update = cmd(1).input.TransactItems[0].Update;
    expect(update.UpdateExpression).not.toContain("#term");
    expect(update.ExpressionAttributeNames).not.toHaveProperty("#term");
  });
  it("the first end date opens a term and lists the org for the expiry sweeper (TERMENDS / end)", async () => {
    ok();
    await call(updateOrg, { orgId: "o1" }, { membershipFeeCents: 25000, membershipExpiresAt: FUTURE });
    const update = cmd(1).input.TransactItems[0].Update;
    expect(update.UpdateExpression).toContain("#term = :term, #g3pk = :g3pk, #g3sk = :ends");
    expect(update.UpdateExpression).not.toContain("REMOVE");
    expect(update.ExpressionAttributeNames).toMatchObject({ "#term": "termId", "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" });
    expect(update.ExpressionAttributeValues[":term"]).toMatch(/^[0-9a-f-]{36}$/);
    expect(update.ExpressionAttributeValues[":g3pk"]).toBe("TERMENDS");
  });
  it("a new date while the term runs keeps its id (paid members follow); after it ended, a new term opens", async () => {
    const later = new Date(Date.now() + 120 * 86_400_000).toISOString();
    send.mockResolvedValueOnce(org({ membershipFeeCents: 25000, termId: "t2", membershipExpiresAt: FUTURE })).mockResolvedValueOnce({});
    await call(updateOrg, { orgId: "o1" }, { membershipExpiresAt: later });
    expect(cmd(1).input.TransactItems[0].Update.ExpressionAttributeValues[":term"]).toBe("t2");
    send.mockResolvedValueOnce(org({ membershipFeeCents: 25000, termId: "t2", membershipExpiresAt: "2020-01-01T00:00:00.000Z" })).mockResolvedValueOnce({});
    await call(updateOrg, { orgId: "o1" }, { membershipExpiresAt: later });
    expect(cmd(3).input.TransactItems[0].Update.ExpressionAttributeValues[":term"]).not.toBe("t2");
  });
  it("clearing the date in a free org ends the term and takes the org off the index", async () => {
    send.mockResolvedValueOnce(org({ termId: "t2", membershipExpiresAt: FUTURE })).mockResolvedValueOnce({});
    expect((await call(updateOrg, { orgId: "o1" }, { membershipExpiresAt: null })).statusCode).toBe(200);
    const update = cmd(1).input.TransactItems[0].Update;
    expect(update.UpdateExpression).toMatch(/ REMOVE #term, #g3pk, #g3sk$/);
    expect(update.ExpressionAttributeValues).not.toHaveProperty(":term");
  });
});

describe("renew-membership", () => {
  const member = (over: Record<string, unknown> = {}) => ({ Item: { status: "approved", joinedTermId: "t1", ...over } });
  const org = (over: Record<string, unknown> = {}) => ({ Item: { status: "active", termId: "t2", membershipExpiresAt: FUTURE, ...over } });

  it("a member of last term joins the new free term (member + org check in one transaction)", async () => {
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce(org()).mockResolvedValueOnce({});
    const res = await call(renew, { orgId: "o1" });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ orgId: "o1", termId: "t2", membershipEndsAt: FUTURE });
    expect(cmd(0).input).toMatchObject({ Key: { PK: "ORG#o1", SK: "MEMBER#officer1" }, ConsistentRead: true });
    const [m, o] = cmd(2).input.TransactItems;
    expect(m.Update.ExpressionAttributeValues[":termId"]).toBe("t2");
    expect(o.ConditionCheck.Key).toEqual({ PK: "ORG#o1", SK: "META" });
  });
  it("refuses with the reason: a term with a fee (pay instead), no open term, already joined, not a member", async () => {
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce(org({ membershipFeeCents: 25000 }));
    expect(await call(renew, { orgId: "o1" })).toMatchObject({ statusCode: 409, body: expect.stringContaining("pay it to renew") });
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce(org({ membershipExpiresAt: "2020-01-01T00:00:00.000Z" }));
    expect(await call(renew, { orgId: "o1" })).toMatchObject({ statusCode: 409, body: expect.stringContaining("no open term") });
    send.mockResolvedValueOnce(member({ joinedTermId: "t2" })).mockResolvedValueOnce(org());
    expect(await call(renew, { orgId: "o1" })).toMatchObject({ statusCode: 409, body: expect.stringContaining("already a member") });
    send.mockResolvedValueOnce({}).mockResolvedValueOnce(org());
    expect((await call(renew, { orgId: "o1" })).statusCode).toBe(404);
    expect(send).toHaveBeenCalledTimes(8); // reads only: nothing was written
  });
  it("a change between the reads and the write (double click, the term or the fee changed) is a 409", async () => {
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce(org()).mockRejectedValueOnce(canceled());
    expect(await call(renew, { orgId: "o1" })).toMatchObject({ statusCode: 409, body: expect.stringContaining("reload") });
  });
});

describe("refund-membership", () => {
  const member = (over: Record<string, unknown> = {}) => ({ Item: { lastPaymentId: "p1", ...over } });

  it("flags the fee payment, queues it at once and answers refund_requested", async () => {
    send.mockResolvedValueOnce(member()).mockResolvedValueOnce({});
    const res = await call(refund, { orgId: "o1", userId: "u1" });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ status: "refund_requested" });
    expect(cmd(1).input.TransactItems).toHaveLength(3);
    expect(cmd(1).input.TransactItems[2].Put.Item).toMatchObject({ action: "member.fee_refund_requested", actorName: "Ben Cruz", userId: "u1", details: { paymentId: "p1" } });
    expect(enqueueRefunds).toHaveBeenCalledWith("https://sqs/queue", ["p1"]);
    expect(requireOrgAccess).toHaveBeenCalledWith("o1", "officer1", "members.review", { whileInactive: true });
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

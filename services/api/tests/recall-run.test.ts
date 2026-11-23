import { beforeEach, describe, expect, it, vi } from "vitest";

// A scripted fake of DynamoDB: each kind of command pulls its next answer from its own queue.
const send = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/db")>()),
  ddb: { send },
}));
import { processRecall } from "../src/lib/recall-run";

type Reply = { ok: unknown } | { fail: Error };
const queues: Record<string, Reply[]> = {};
const queue = (kind: string, ...replies: Reply[]) => {
  queues[kind] = replies;
};
const canceled = (...codes: string[]) =>
  Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const conditionFailed = () => Object.assign(new Error("x"), { name: "ConditionalCheckFailedException" });
const kindsSeen = () => send.mock.calls.map((c) => c[0].constructor.name);

const NOW = "2030-01-01T00:00:00.000Z";
const held = { userId: "u1", tierId: "t1", status: "held", pricePaidCents: 10000, holdExpiresAt: "2030-01-01T00:10:00.000Z" };
const free = { userId: "u2", tierId: "t1", status: "confirmed", pricePaidCents: 0 };
const paid = { userId: "u3", tierId: "t2", status: "confirmed", pricePaidCents: 10000 };
const done = { userId: "u4", tierId: "t1", status: "cancelled", pricePaidCents: 0 };

beforeEach(() => {
  send.mockReset();
  for (const k of Object.keys(queues)) delete queues[k];
  send.mockImplementation(async (cmd: { constructor: { name: string } }) => {
    const reply = queues[cmd.constructor.name]?.shift();
    if (!reply) throw new Error(`unexpected ${cmd.constructor.name}`);
    if ("fail" in reply) throw reply.fail;
    return reply.ok;
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("processRecall", () => {
  it("releases the hold, cancels the free ticket, marks the paid one for refund, skips the rest", async () => {
    queue("QueryCommand", { ok: { Items: [held, free, paid, done] } });
    queue("TransactWriteCommand", { ok: {} }, { ok: {} }); // release (hold), cancel (free)
    queue("UpdateCommand", { ok: {} }); // refund_pending
    expect(await processRecall("e1", NOW)).toEqual({ released: 1, cancelled: 1, refundPending: 1, skipped: 1, failed: 0 });
  });

  it("a paid ticket WITH a payment is marked refund_pending and its payment flagged, in one transaction", async () => {
    queue("QueryCommand", { ok: { Items: [{ ...paid, paymentId: "p1" }] } });
    queue("TransactWriteCommand", { ok: {} });
    expect(await processRecall("e1", NOW)).toMatchObject({ refundPending: 1, failed: 0 });
    expect(kindsSeen()).toEqual(["QueryCommand", "TransactWriteCommand"]);
  });

  it("a payment that is not in the paid state is reported, not retried", async () => {
    queue("QueryCommand", { ok: { Items: [{ ...paid, paymentId: "p1" }] } });
    queue("TransactWriteCommand", { fail: canceled("None", "ConditionalCheckFailed") });
    expect(await processRecall("e1", NOW)).toMatchObject({ refundPending: 0, failed: 1 });
  });

  it("a ticket that changed meanwhile is read again before its refund is asked for", async () => {
    queue("QueryCommand", { ok: { Items: [{ ...paid, paymentId: "p1" }] } });
    queue("TransactWriteCommand", { fail: canceled("ConditionalCheckFailed", "None") }, { ok: {} });
    queue("GetCommand", { ok: { Item: { ...paid, paymentId: "p1" } } });
    expect(await processRecall("e1", NOW)).toMatchObject({ refundPending: 1, failed: 0 });
  });

  it("reads every page of tickets", async () => {
    queue("QueryCommand", { ok: { Items: [free], LastEvaluatedKey: { k: 1 } } }, { ok: { Items: [{ ...free, userId: "u9" }] } });
    queue("TransactWriteCommand", { ok: {} }, { ok: {} });
    expect(await processRecall("e1", NOW)).toMatchObject({ cancelled: 2 });
    // calls: page 1 query, its ticket, page 2 query, its ticket
    expect(kindsSeen()).toEqual(["QueryCommand", "TransactWriteCommand", "QueryCommand", "TransactWriteCommand"]);
    expect(send.mock.calls[0][0].input.ExclusiveStartKey).toBeUndefined();
    expect(send.mock.calls[2][0].input.ExclusiveStartKey).toEqual({ k: 1 });
  });

  it("an event without tickets: nothing to do", async () => {
    queue("QueryCommand", { ok: { Items: [] } });
    expect(await processRecall("e1", NOW)).toEqual({ released: 0, cancelled: 0, refundPending: 0, skipped: 0, failed: 0 });
  });

  it("a hold confirmed by a payment while we ran: read again, then marked for refund", async () => {
    queue("QueryCommand", { ok: { Items: [held] } });
    queue("TransactWriteCommand", { fail: canceled("ConditionalCheckFailed", "None") }); // release: no longer held
    queue("GetCommand", { ok: { Item: { ...held, status: "confirmed" } } });
    queue("UpdateCommand", { ok: {} });
    expect(await processRecall("e1", NOW)).toMatchObject({ released: 0, refundPending: 1, failed: 0 });
  });

  it("a ticket someone else already cancelled meanwhile is skipped", async () => {
    queue("QueryCommand", { ok: { Items: [free] } });
    queue("TransactWriteCommand", { fail: canceled("ConditionalCheckFailed", "None") });
    queue("GetCommand", { ok: { Item: { ...free, status: "cancelled" } } });
    expect(await processRecall("e1", NOW)).toMatchObject({ cancelled: 0, skipped: 1 });
  });

  it("a ticket deleted meanwhile (for example by TTL) is skipped", async () => {
    queue("QueryCommand", { ok: { Items: [paid] } });
    queue("UpdateCommand", { fail: conditionFailed() });
    queue("GetCommand", { ok: {} });
    expect(await processRecall("e1", NOW)).toMatchObject({ refundPending: 0, skipped: 1 });
  });

  it("inconsistent tier counters: the ticket is counted as failed, the run goes on", async () => {
    queue("QueryCommand", { ok: { Items: [free, { ...free, userId: "u9" }] } });
    queue("TransactWriteCommand", { fail: canceled("None", "ConditionalCheckFailed") }, { ok: {} });
    expect(await processRecall("e1", NOW)).toMatchObject({ failed: 1, cancelled: 1 });
    expect(console.error).toHaveBeenCalled();
  });

  it("a ticket that keeps changing is given up on after several rounds", async () => {
    queue("QueryCommand", { ok: { Items: [free] } });
    queue("TransactWriteCommand", ...Array.from({ length: 6 }, () => ({ fail: canceled("TransactionConflict", "None") }) as Reply));
    queue("GetCommand", ...Array.from({ length: 6 }, () => ({ ok: { Item: free } }) as Reply));
    expect(await processRecall("e1", NOW)).toMatchObject({ failed: 1, cancelled: 0 });
  });

  it("any other error is thrown, so the whole run is retried", async () => {
    queue("QueryCommand", { ok: { Items: [free] } });
    queue("TransactWriteCommand", { fail: new Error("boom") });
    await expect(processRecall("e1", NOW)).rejects.toThrow("boom");
    expect(kindsSeen()).toEqual(["QueryCommand", "TransactWriteCommand"]);
  });
});
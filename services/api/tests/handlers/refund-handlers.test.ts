import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
const processRefund = vi.hoisted(() => vi.fn());
const getSecret = vi.hoisted(() => vi.fn());
const enqueueRefunds = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/payments/refund-run", () => ({ processRefund }));
vi.mock("../../src/lib/core/secrets", () => ({ getSecret }));
vi.mock("../../src/lib/payments/refund-queue", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/payments/refund-queue")>()),
  enqueueRefunds,
}));
import { handler as enqueueHandler } from "../../src/handlers/enqueue-refunds";
import { handler as workerHandler } from "../../src/handlers/process-refund";
import { parseRefundMessage, refundMessage } from "../../src/lib/payments/refund-queue";

const condFailed = () => Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });

beforeEach(() => {
  send.mockReset();
  processRefund.mockReset();
  getSecret.mockReset().mockResolvedValue("sk_test_x");
  enqueueRefunds.mockReset().mockResolvedValue([]);
  process.env.REFUND_QUEUE_URL = "https://sqs/queue";
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("refund messages", () => {
  it("carry only the payment id, and anything else is refused", () => {
    expect(parseRefundMessage(refundMessage("p1"))).toBe("p1");
    for (const bad of [undefined, "", "not json", "{}", '{"paymentId":5}', '{"paymentId":""}']) expect(parseRefundMessage(bad), String(bad)).toBeNull();
  });
});

describe("process-refund handler (the queue worker)", () => {
  const record = (messageId: string, body: string) => ({ messageId, body });

  it("refunds each message and reports nothing when all went well", async () => {
    processRefund.mockResolvedValue("refunded");
    const res = await workerHandler({ Records: [record("m1", refundMessage("p1"))] });
    expect(res).toEqual({ batchItemFailures: [] });
    expect(processRefund).toHaveBeenCalledWith("p1", "sk_test_x", expect.any(String));
  });

  it("an error processRefund could not record is reported by message id so the queue retries it", async () => {
    processRefund.mockRejectedValueOnce(new Error("throttled")).mockResolvedValueOnce("refunded");
    const res = await workerHandler({ Records: [record("m1", refundMessage("p1")), record("m2", refundMessage("p2"))] });
    expect(res).toEqual({ batchItemFailures: [{ itemIdentifier: "m1" }] });
  });

  it("12h: a failed try (left claimed for the sweeper) is NOT reported: the message is done, no dead-letter queue", async () => {
    processRefund.mockResolvedValueOnce("retry");
    const res = await workerHandler({ Records: [record("m1", refundMessage("p1"))] });
    expect(res).toEqual({ batchItemFailures: [] });
  });

  it("a malformed message is dropped (retrying cannot fix it)", async () => {
    const res = await workerHandler({ Records: [record("m1", "garbage")] });
    expect(res).toEqual({ batchItemFailures: [] });
    expect(processRefund).not.toHaveBeenCalled();
  });

  it("an unreadable secret fails the message (it is retried)", async () => {
    getSecret.mockRejectedValueOnce(new Error("no secret"));
    const res = await workerHandler({ Records: [record("m1", refundMessage("p1"))] });
    expect(res.batchItemFailures).toEqual([{ itemIdentifier: "m1" }]);
  });
});

describe("enqueue-refunds handler (the sweeper)", () => {
  // The handler sends two queries first (the needs_refund list, then the stale claims), then one update per payment.
  it("queues every waiting payment it can claim for queueing", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }, { paymentId: "p2" }] }).mockResolvedValueOnce({ Items: [] }).mockResolvedValue({});
    await enqueueHandler();
    expect(enqueueRefunds).toHaveBeenCalledWith("https://sqs/queue", ["p1", "p2"]);
  });

  it("skips a payment that was queued recently or that the worker already took", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }, { paymentId: "p2" }] }).mockResolvedValueOnce({ Items: [] }).mockRejectedValueOnce(condFailed()).mockResolvedValueOnce({});
    await enqueueHandler();
    expect(enqueueRefunds).toHaveBeenCalledWith("https://sqs/queue", ["p2"]);
  });

  it("12h: also queues claims older than 10 minutes again, each with the stale-claim condition", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockResolvedValueOnce({ Items: [{ paymentId: "p9" }] }).mockResolvedValue({});
    const before = Date.now();
    await enqueueHandler();
    expect(enqueueRefunds).toHaveBeenCalledWith("https://sqs/queue", ["p1", "p9"]);
    const staleQuery = send.mock.calls[1]![0].input;
    expect(staleQuery.ExpressionAttributeValues[":pk"]).toBe("PAYMENTS#refunding");
    const cutoff = Date.parse(staleQuery.ExpressionAttributeValues[":before"]);
    expect(before - cutoff).toBeGreaterThanOrEqual(10 * 60_000 - 1000);
    expect(before - cutoff).toBeLessThanOrEqual(10 * 60_000 + 1000);
    const requeue = send.mock.calls[3]![0].input;
    expect(requeue.Key).toEqual({ PK: "PAYMENT#p9", SK: "META" });
    expect(requeue.ConditionExpression).toContain("#status = :refunding AND #claimedAt < :staleBefore");
  });

  it("12h: a stale claim the worker took or settled meanwhile is skipped", async () => {
    send.mockResolvedValueOnce({ Items: [] }).mockResolvedValueOnce({ Items: [{ paymentId: "p9" }] }).mockRejectedValueOnce(condFailed());
    await enqueueHandler();
    expect(enqueueRefunds).not.toHaveBeenCalled();
  });

  it("sends nothing when nothing is waiting", async () => {
    send.mockResolvedValueOnce({ Items: [] }).mockResolvedValueOnce({ Items: [] });
    await enqueueHandler();
    expect(enqueueRefunds).not.toHaveBeenCalled();
  });

  it("a real DynamoDB failure is thrown (the schedule runs again in 2 minutes)", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockResolvedValueOnce({ Items: [] }).mockRejectedValueOnce(new Error("throttled"));
    await expect(enqueueHandler()).rejects.toThrow("throttled");
  });
});

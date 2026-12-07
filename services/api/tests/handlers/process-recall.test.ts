import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RecallRecord } from "../../src/lib/events/recall-rules";

const send = vi.hoisted(() => vi.fn());
const run = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/events/recall-run", () => ({ processRecall: run }));
import { handler } from "../../src/handlers/process-recall";

const job = (seq: string | undefined, eventId: string): RecallRecord => ({
  eventName: "INSERT",
  dynamodb: { ...(seq !== undefined && { SequenceNumber: seq }), Keys: { PK: { S: `RECALL#${eventId}` }, SK: { S: "JOB" } } },
});
const counts = { released: 1, cancelled: 2, refundPending: 3, skipped: 0, failed: 0 };

const conditionFailed = () => Object.assign(new Error("x"), { name: "ConditionalCheckFailedException" });

beforeEach(() => {
  send.mockReset();
  run.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("process-recall handler", () => {
  it("processes the event, then marks the job done with the counts", async () => {
    run.mockResolvedValueOnce(counts);
    send.mockResolvedValueOnce({});
    expect(await handler({ Records: [job("1", "e1")] })).toEqual({ batchItemFailures: [] });
    expect(run.mock.calls[0][0]).toBe("e1");
    const update = send.mock.calls[0][0].input;
    expect(update.Key).toEqual({ PK: "RECALL#e1", SK: "JOB" });
    expect(update.ExpressionAttributeValues[":status"]).toBe("done");
    expect(update.ExpressionAttributeValues[":counts"]).toEqual(counts);
  });

  it("a missing job item is not an error: the tickets are dealt with, nothing is recorded, nothing is created", async () => {
    run.mockResolvedValueOnce(counts);
    send.mockRejectedValueOnce(conditionFailed());
    expect(await handler({ Records: [job("1", "e1")] })).toEqual({ batchItemFailures: [] });
    expect(console.warn).toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("any other failure while recording the result is reported, so the run is retried", async () => {
    run.mockResolvedValueOnce(counts);
    send.mockRejectedValueOnce(new Error("boom"));
    expect(await handler({ Records: [job("3", "e1")] })).toEqual({ batchItemFailures: [{ itemIdentifier: "3" }] });
  });

  it("failed tickets make the job done_with_errors", async () => {
    run.mockResolvedValueOnce({ ...counts, failed: 1 });
    send.mockResolvedValueOnce({});
    await handler({ Records: [job("1", "e1")] });
    expect(send.mock.calls[0][0].input.ExpressionAttributeValues[":status"]).toBe("done_with_errors");
  });

  it("ignores records that are not a job insertion", async () => {
    const out = await handler({ Records: [{ ...job("1", "e1"), eventName: "MODIFY" }, { eventName: "INSERT" }] });
    expect(out).toEqual({ batchItemFailures: [] });
    expect(run).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it("a failed run is reported by sequence number and the job is not marked done", async () => {
    run.mockRejectedValueOnce(new Error("boom"));
    const out = await handler({ Records: [job("7", "e1")] });
    expect(out).toEqual({ batchItemFailures: [{ itemIdentifier: "7" }] });
    expect(send).not.toHaveBeenCalled();
    // The recall alarm (infra/envs/dev/alarms.tf) counts exactly this phrase: rewording it silences the alarm.
    expect(console.error).toHaveBeenCalledWith("recall processing failed", "e1", expect.any(Error));
  });

  it("a failure without a sequence number fails the whole batch", async () => {
    run.mockRejectedValueOnce(new Error("boom"));
    await expect(handler({ Records: [job(undefined, "e1")] })).rejects.toThrow("boom");
  });

  it("an empty event is fine", async () => {
    expect(await handler({})).toEqual({ batchItemFailures: [] });
  });
});
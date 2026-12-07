import { beforeEach, describe, expect, it, vi } from "vitest";

// The handler is tested with the secret store and the refund run replaced; the message parser is the real one.
const getSecret = vi.hoisted(() => vi.fn());
const processRefund = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/secrets", () => ({ getSecret }));
vi.mock("../../src/lib/payments/refund-run", () => ({ processRefund }));
import { handler } from "../../src/handlers/process-refund";

const message = (messageId: string, body: string | undefined) => ({ messageId, body });

beforeEach(() => {
  getSecret.mockReset().mockResolvedValue("sk_test");
  processRefund.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("process-refund handler", () => {
  it("logs one line per payment with its outcome; a refund that gave up logs exactly 'refund <id> failed'", async () => {
    processRefund.mockResolvedValueOnce("failed");
    expect(await handler({ Records: [message("m1", JSON.stringify({ paymentId: "p1" }))] })).toEqual({ batchItemFailures: [] });
    // The refund alarm (infra/envs/dev/alarms.tf) matches this INFO line: changing it silences the alarm.
    expect(console.log).toHaveBeenCalledWith("refund", "p1", "failed");
  });

  it("an error the run could not even record is reported by message id (SQS retries it, then the dead-letter queue)", async () => {
    processRefund.mockRejectedValueOnce(new Error("throttled"));
    expect(await handler({ Records: [message("m2", JSON.stringify({ paymentId: "p2" }))] })).toEqual({ batchItemFailures: [{ itemIdentifier: "m2" }] });
    expect(console.error).toHaveBeenCalled();
  });

  it("a message without a payment id is dropped, not retried", async () => {
    expect(await handler({ Records: [message("m3", "{}")] })).toEqual({ batchItemFailures: [] });
    expect(processRefund).not.toHaveBeenCalled();
  });
});

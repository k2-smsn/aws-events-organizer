import { beforeEach, describe, expect, it, vi } from "vitest";

// The processor talks to DynamoDB through ddb.send: replace it, keep the real error helpers.
const send = vi.hoisted(() => vi.fn());
const syncSoldOut = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/db")>()),
  ddb: { send },
}));
vi.mock("../src/lib/sold-out", () => ({ syncSoldOut }));

import { processPaidEvent } from "../src/lib/payment-webhook";

const NOW = "2030-01-01T00:10:00.000Z";
const F = "ConditionalCheckFailed";
const canceled = (...codes: string[]) =>
  Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const condFailed = () => Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });

describe("processPaidEvent", () => {
  const paid = { paymentRef: "p1", checkoutSessionId: "cs_1", paymongoPaymentId: "pay_1", amountCents: 15000 };
  const pending = { status: "pending", eventId: "e1", userId: "u1", tierId: "t1", amountCents: 15000 };
  const kinds = () => send.mock.calls.map((c) => (c[0] as { constructor: { name: string } }).constructor.name);

  beforeEach(() => {
    send.mockReset();
    syncSoldOut.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("an unknown reference is acknowledged and changes nothing", async () => {
    send.mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "unknown_payment" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a pending payment is confirmed in one transaction and the sold-out badge is refreshed", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
    expect(kinds()).toEqual(["GetCommand", "TransactWriteCommand"]);
    expect(syncSoldOut).toHaveBeenCalledWith("e1");
  });

  it("a failing badge refresh does not undo the payment", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    syncSoldOut.mockRejectedValueOnce(new Error("boom"));
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
  });

  it("a payment that is already paid is a duplicate: no transaction", async () => {
    send.mockResolvedValueOnce({ Item: { ...pending, status: "paid", paymongoPaymentId: "pay_1" } });
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "duplicate" });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a DIFFERENT pay id on a settled payment is recorded as an extra payment", async () => {
    send.mockResolvedValueOnce({ Item: { ...pending, status: "paid", paymongoPaymentId: "pay_OLD" } }).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "duplicate" });
    expect(kinds()).toEqual(["GetCommand", "UpdateCommand"]);
  });

  it("a duplicate caught by the transaction itself is acknowledged", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled(F, "None", "None", "None")).mockResolvedValueOnce({ Item: { ...pending, status: "paid", paymongoPaymentId: "pay_1" } });
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "duplicate" });
  });

  it("a hold that is gone flags the payment for a refund", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", F, "None", "None")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "no_hold" });
    expect(kinds()).toEqual(["GetCommand", "TransactWriteCommand", "UpdateCommand"]);
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it("a recalled event flags the payment; wrong counters flag it too", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", "None", "None", F)).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "event_not_published" });
    send.mockReset();
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", "None", F, "None")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "counters" });
  });

  it("an amount that differs from the one we asked for is flagged and nothing is confirmed", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    expect(await processPaidEvent({ ...paid, amountCents: 100 }, NOW)).toEqual({ outcome: "needs_refund", reason: "amount_mismatch" });
    expect(kinds()).toEqual(["GetCommand", "UpdateCommand"]);
  });

  it("flagging loses a race with another delivery: treated as a duplicate", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", F, "None", "None")).mockRejectedValueOnce(condFailed());
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "duplicate" });
  });

  it("a conflict with another writer is retried", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", "None", "None", "None")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
    expect(kinds()).toEqual(["GetCommand", "TransactWriteCommand", "TransactWriteCommand"]);
  });

  it("a real failure is thrown so PayMongo retries", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(new Error("throttled"));
    await expect(processPaidEvent(paid, NOW)).rejects.toThrow("throttled");
  });
});

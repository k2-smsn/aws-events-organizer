import { beforeEach, describe, expect, it, vi } from "vitest";

// The processor talks to DynamoDB through ddb.send: replace it, keep the real error helpers.
const send = vi.hoisted(() => vi.fn());
const syncSoldOut = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/db")>()),
  ddb: { send },
}));
vi.mock("../src/lib/sold-out", () => ({ syncSoldOut }));

import { processPaidEvent, processRefundEvent } from "../src/lib/payment-webhook";

const NOW = "2030-01-01T00:10:00.000Z";
const F = "ConditionalCheckFailed";
const EVENT = { Item: { title: "Intramurals Night" } };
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
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
    expect(kinds()).toEqual(["GetCommand", "GetCommand", "TransactWriteCommand"]);
    expect(syncSoldOut).toHaveBeenCalledWith("e1");
  });

  it("the same transaction gives the student a \"ticket confirmed\" note with the event title", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockResolvedValueOnce({});
    await processPaidEvent(paid, NOW);
    expect(send.mock.calls[1]![0].input).toMatchObject({ Key: { PK: "EVENT#e1", SK: "META" } });
    const items = send.mock.calls[2]![0].input.TransactItems;
    expect(items).toHaveLength(5);
    expect(items[4].Put.Item).toMatchObject({ PK: "USER#u1", kind: "ticket_confirmed", body: "Your ticket for Intramurals Night is confirmed.", eventId: "e1" });
  });

  it("a failed title read does not hold up the payment: the note just has the plain wording", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(new Error("throttled")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
    expect(send.mock.calls[2]![0].input.TransactItems[4].Put.Item.body).toBe("Your ticket is confirmed.");
  });

  it("an event with no title gives the plain wording too", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({}).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
    expect(send.mock.calls[2]![0].input.TransactItems[4].Put.Item.body).toBe("Your ticket is confirmed.");
  });

  it("a failing badge refresh does not undo the payment", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockResolvedValueOnce({});
    syncSoldOut.mockRejectedValueOnce(new Error("boom"));
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
  });

  describe("a MEMBERSHIP fee payment", () => {
    const fee = { status: "pending", purpose: "membership", orgId: "o1", userId: "u1", amountCents: 25000, termEndsAt: "2030-06-01T00:00:00.000Z" };
    const feePaid = { ...paid, amountCents: 25000 };

    it("pays up the member in one transaction of three items, and does not touch ticket sales", async () => {
      send.mockResolvedValueOnce({ Item: fee }).mockResolvedValueOnce({});
      expect(await processPaidEvent(feePaid, NOW)).toEqual({ outcome: "confirmed" });
      const items = send.mock.calls[1]![0].input.TransactItems;
      expect(items).toHaveLength(3);
      expect(items[1].Update.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
      expect(items[1].Update.ExpressionAttributeValues[":termEndsAt"]).toBe("2030-06-01T00:00:00.000Z");
      expect(syncSoldOut).not.toHaveBeenCalled();
    });
    it("a membership that is no longer what this payment was for is flagged for a refund, as an orphan", async () => {
      send.mockResolvedValueOnce({ Item: fee }).mockRejectedValueOnce(canceled("None", F, "None")).mockResolvedValueOnce({});
      expect(await processPaidEvent(feePaid, NOW)).toEqual({ outcome: "needs_refund", reason: "no_membership" });
      expect(send.mock.calls[2]![0].input.ExpressionAttributeValues).toMatchObject({ ":kind": "orphan", ":reason": "no_membership" });
    });
    it("an inactive org is flagged the same way", async () => {
      send.mockResolvedValueOnce({ Item: fee }).mockRejectedValueOnce(canceled("None", "None", F)).mockResolvedValueOnce({});
      expect(await processPaidEvent(feePaid, NOW)).toEqual({ outcome: "needs_refund", reason: "no_membership" });
    });
    it("a duplicate delivery changes nothing, and the amount is checked like a ticket's", async () => {
      send.mockResolvedValueOnce({ Item: { ...fee, status: "paid", paymongoPaymentId: "pay_1" } });
      expect(await processPaidEvent(feePaid, NOW)).toEqual({ outcome: "duplicate" });
      send.mockResolvedValueOnce({ Item: fee }).mockResolvedValueOnce({});
      expect(await processPaidEvent({ ...feePaid, amountCents: 100 }, NOW)).toEqual({ outcome: "needs_refund", reason: "amount_mismatch" });
    });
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
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockRejectedValueOnce(canceled(F, "None", "None", "None")).mockResolvedValueOnce({ Item: { ...pending, status: "paid", paymongoPaymentId: "pay_1" } });
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "duplicate" });
  });

  it("a hold that is gone flags the payment for a refund", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockRejectedValueOnce(canceled("None", F, "None", "None")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "no_hold" });
    expect(kinds()).toEqual(["GetCommand", "GetCommand", "TransactWriteCommand", "UpdateCommand"]);
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it("a recalled event flags the payment; wrong counters flag it too", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockRejectedValueOnce(canceled("None", "None", "None", F)).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "event_not_published" });
    send.mockReset();
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockRejectedValueOnce(canceled("None", "None", F, "None")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "counters" });
  });

  it("an amount that differs from the one we asked for is flagged and nothing is confirmed", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    expect(await processPaidEvent({ ...paid, amountCents: 100 }, NOW)).toEqual({ outcome: "needs_refund", reason: "amount_mismatch" });
    expect(kinds()).toEqual(["GetCommand", "UpdateCommand"]);
  });

  it("flagging loses a race with another delivery: treated as a duplicate", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockRejectedValueOnce(canceled("None", F, "None", "None")).mockRejectedValueOnce(condFailed());
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "duplicate" });
  });

  it("a conflict with another writer is retried", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockRejectedValueOnce(canceled("None", "None", "None", "None")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
    expect(kinds()).toEqual(["GetCommand", "GetCommand", "TransactWriteCommand", "TransactWriteCommand"]);
  });

  it("a real failure is thrown so PayMongo retries", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce(EVENT).mockRejectedValueOnce(new Error("throttled"));
    await expect(processPaidEvent(paid, NOW)).rejects.toThrow("throttled");
  });
});

describe("processRefundEvent", () => {
  const refund = { paymongoPaymentId: "pay_1", refundId: "ref_1", status: "succeeded" };

  beforeEach(() => {
    send.mockReset();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("finds the payment by PayMongo's pay_ id (GSI2) and records the new status", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockResolvedValueOnce({});
    expect(await processRefundEvent(refund, NOW)).toBe("recorded");
    const query = send.mock.calls[0]![0].input;
    expect(query.IndexName).toBe("GSI2");
    expect(query.ExpressionAttributeValues).toEqual({ ":pk": "PAYID#pay_1", ":sk": "PAYMENT" });
    expect(send.mock.calls[1]![0].input.Key).toEqual({ PK: "PAYMENT#p1", SK: "META" });
  });
  it("a refund of a payment we do not know is acknowledged", async () => {
    send.mockResolvedValueOnce({ Items: [] });
    expect(await processRefundEvent(refund, NOW)).toBe("unknown_payment");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("a payment that is not settled yet (the worker is still deciding) is left alone", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockRejectedValueOnce(condFailed());
    expect(await processRefundEvent(refund, NOW)).toBe("ignored");
  });
  it("a failed refund is recorded and logged loudly", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockResolvedValueOnce({});
    expect(await processRefundEvent({ ...refund, status: "failed" }, NOW)).toBe("recorded");
    expect(console.error).toHaveBeenCalled();
  });
  it("a real failure is thrown so PayMongo retries", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(processRefundEvent(refund, NOW)).rejects.toThrow("throttled");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// The processor talks to DynamoDB through ddb.send: replace it, keep the real error helpers.
const send = vi.hoisted(() => vi.fn());
const syncSoldOut = vi.hoisted(() => vi.fn());
const readEventTitle = vi.hoisted(() => vi.fn());
const readUserName = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../../src/lib/events/sold-out", () => ({ syncSoldOut }));
vi.mock("../../../src/lib/events/event-title", () => ({ readEventTitle }));
vi.mock("../../../src/lib/account/user-name", () => ({ readUserName }));

import { processPaidEvent, processRefundEvent } from "../../../src/lib/payments/payment-webhook";

const NOW = "2030-01-01T00:10:00.000Z";
const F = "ConditionalCheckFailed";
const canceled = (...codes: string[]) =>
  Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });

describe("processPaidEvent", () => {
  const paid = { paymentRef: "p1", checkoutSessionId: "cs_1", paymongoPaymentId: "pay_1", amountCents: 15000 };
  const pending = { paymentId: "p1", status: "pending", orgId: "o1", eventId: "e1", userId: "u1", tierId: "t1", amountCents: 15000 };
  const kinds = () => send.mock.calls.map((c) => (c[0] as { constructor: { name: string } }).constructor.name);

  beforeEach(() => {
    send.mockReset();
    syncSoldOut.mockReset();
    readEventTitle.mockReset();
    readEventTitle.mockResolvedValue("Intramurals Night");
    readUserName.mockReset();
    readUserName.mockResolvedValue("Dan Santos");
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

  it("the same transaction gives the student a \"ticket confirmed\" note with the event title", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    await processPaidEvent(paid, NOW);
    expect(readEventTitle).toHaveBeenCalledWith("e1");
    const items = send.mock.calls[1]![0].input.TransactItems;
    expect(items).toHaveLength(7);
    expect(items[4].Put.Item).toMatchObject({ PK: "USER#u1", kind: "ticket_confirmed", body: "Your ticket for Intramurals Night is confirmed.", eventId: "e1" });
  });

  it("12k: the same transaction writes the org's ledger line (money in) and adds it to the org's totals", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    await processPaidEvent(paid, NOW);
    expect(readUserName).toHaveBeenCalledWith("u1");
    const items = send.mock.calls[1]![0].input.TransactItems;
    expect(items[5].Put.Item).toMatchObject({ PK: "ORGMONEY#o1", flow: "in", amountCents: 15000, purpose: "ticket", userName: "Dan Santos", eventTitle: "Intramurals Night" });
    expect(items[5].Put.Item.reason).toBeUndefined(); // a plain sale has no reason
    expect(items[6].Update.Key).toEqual({ PK: "ORGMONEY#o1", SK: "TOTALS" });
    expect(items[6].Update.ExpressionAttributeValues).toMatchObject({ ":amount": 15000 });
    expect(items[6].Update.ExpressionAttributeNames["#sum"]).toBe("inCents");
  });

  it("12k: a payment without an org (made before payments stored one) is confirmed with no ledger items", async () => {
    send.mockResolvedValueOnce({ Item: { ...pending, orgId: undefined } }).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
    expect(send.mock.calls[1]![0].input.TransactItems).toHaveLength(5);
  });

  it("an event whose title cannot be read does not hold up the payment: the note has the plain wording", async () => {
    readEventTitle.mockResolvedValueOnce(undefined);
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
    expect(send.mock.calls[1]![0].input.TransactItems[4].Put.Item.body).toBe("Your ticket is confirmed.");
  });

  it("a failing badge refresh does not undo the payment", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    syncSoldOut.mockRejectedValueOnce(new Error("boom"));
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "confirmed" });
  });

  describe("a MEMBERSHIP fee payment", () => {
    const fee = { paymentId: "p1", status: "pending", purpose: "membership", orgId: "o1", userId: "u1", amountCents: 25000, termId: "t2", termEndsAt: "2030-06-01T00:00:00.000Z" };
    const feePaid = { ...paid, amountCents: 25000 };

    it("pays up the member in one transaction of three items, and does not touch ticket sales", async () => {
      send.mockResolvedValueOnce({ Item: fee }).mockResolvedValueOnce({});
      expect(await processPaidEvent(feePaid, NOW)).toEqual({ outcome: "confirmed" });
      const items = send.mock.calls[1]![0].input.TransactItems;
      expect(items).toHaveLength(5); // payment, member, org check, then the ledger line and totals
      expect(items[3].Put.Item).toMatchObject({ PK: "ORGMONEY#o1", flow: "in", amountCents: 25000, purpose: "membership", userName: "Dan Santos" });
      expect(items[3].Put.Item.eventTitle).toBeUndefined();
      expect(items[1].Update.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
      expect(items[1].Update.ExpressionAttributeValues[":termId"]).toBe("t2"); // the term the payment charged
      expect(items[2].ConditionCheck.ExpressionAttributeValues[":termId"]).toBe("t2");
      // The fee's refund window, 28 days and at most until the term end, and the student's history key
      expect(items[0].Update.ExpressionAttributeValues).toMatchObject({ ":until": "2030-01-29T00:10:00.000Z", ":gsi3pk": "MYPAY#u1" });
      expect(syncSoldOut).not.toHaveBeenCalled();
      expect(readEventTitle).not.toHaveBeenCalled(); // no note for a membership payment yet
    });
    it("a membership that is no longer what this payment was for is flagged for a refund, as an orphan", async () => {
      send.mockResolvedValueOnce({ Item: fee }).mockRejectedValueOnce(canceled("None", F, "None")).mockResolvedValueOnce({});
      expect(await processPaidEvent(feePaid, NOW)).toEqual({ outcome: "needs_refund", reason: "no_membership" });
      const items = send.mock.calls[2]![0].input.TransactItems;
      expect(items[0].Update.ExpressionAttributeValues).toMatchObject({ ":kind": "orphan", ":reason": "no_membership" });
      expect(items).toHaveLength(3); // the flag and the ledger (money in, with the reason): no note
      expect(items[1].Put.Item).toMatchObject({ flow: "in", amountCents: 25000, reason: "no_membership" });
      expect(kinds()).toEqual(["GetCommand", "TransactWriteCommand", "TransactWriteCommand"]);
    });
    it("a membership flag that loses a race with another delivery is a duplicate", async () => {
      send.mockResolvedValueOnce({ Item: fee }).mockRejectedValueOnce(canceled("None", F, "None")).mockRejectedValueOnce(canceled(F, "None", "None"));
      expect(await processPaidEvent(feePaid, NOW)).toEqual({ outcome: "duplicate" });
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
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled(F, "None", "None", "None")).mockResolvedValueOnce({ Item: { ...pending, status: "paid", paymongoPaymentId: "pay_1" } });
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "duplicate" });
  });

  it("a hold that is gone flags the payment for a refund", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", F, "None", "None")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "no_hold" });
    expect(kinds()).toEqual(["GetCommand", "TransactWriteCommand", "TransactWriteCommand"]);
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it("the student is told in the same transaction that flags the payment (two items: the flag, then the note)", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", F, "None", "None")).mockResolvedValueOnce({});
    await processPaidEvent(paid, NOW);
    const items = send.mock.calls[2]![0].input.TransactItems;
    expect(items).toHaveLength(4); // and the org's ledger line and totals, because the money did arrive
    expect(items[2].Put.Item).toMatchObject({ PK: "ORGMONEY#o1", flow: "in", amountCents: 15000, reason: "no_hold" });
    expect(items[0].Update.Key).toEqual({ PK: "PAYMENT#p1", SK: "META" });
    expect(items[0].Update.ExpressionAttributeValues).toMatchObject({ ":kind": "orphan", ":reason": "no_hold", ":pending": "pending" });
    expect(items[1].Put.Item).toMatchObject({
      PK: "USER#u1",
      kind: "payment_refunding",
      body: "Your payment for Intramurals Night arrived after your hold expired, so it is being refunded.",
      eventId: "e1",
    });
  });

  it("a recalled event flags the payment; wrong counters flag it too", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", "None", "None", F)).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "event_not_published" });
    expect(send.mock.calls[2]![0].input.TransactItems[1].Put.Item.body).toBe("Intramurals Night is no longer on sale, so your payment is being refunded.");
    send.mockReset();
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", "None", F, "None")).mockResolvedValueOnce({});
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "needs_refund", reason: "counters" });
    expect(send.mock.calls[2]![0].input.TransactItems[1].Put.Item.body).toBe("We could not confirm your ticket for Intramurals Night, so your payment is being refunded.");
  });

  it("an amount that differs from the one we asked for is flagged and nothing is confirmed", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockResolvedValueOnce({});
    expect(await processPaidEvent({ ...paid, amountCents: 100 }, NOW)).toEqual({ outcome: "needs_refund", reason: "amount_mismatch" });
    expect(kinds()).toEqual(["GetCommand", "TransactWriteCommand"]);
    expect(send.mock.calls[1]![0].input.TransactItems[1].Put.Item.kind).toBe("payment_refunding");
  });

  it("flagging loses a race with another delivery: treated as a duplicate", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", F, "None", "None")).mockRejectedValueOnce(canceled(F, "None"));
    expect(await processPaidEvent(paid, NOW)).toEqual({ outcome: "duplicate" });
  });

  it("a flag that fails for another reason is thrown so PayMongo retries (no half-flagged payment, no lonely note)", async () => {
    send.mockResolvedValueOnce({ Item: pending }).mockRejectedValueOnce(canceled("None", F, "None", "None")).mockRejectedValueOnce(canceled("None", "TransactionConflict"));
    await expect(processPaidEvent(paid, NOW)).rejects.toThrow();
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

describe("processRefundEvent", () => {
  const refund = { paymongoPaymentId: "pay_1", refundId: "ref_1", status: "succeeded" };

  beforeEach(() => {
    send.mockReset();
    readEventTitle.mockReset();
    readEventTitle.mockResolvedValue("Intramurals Night");
    readUserName.mockReset();
    readUserName.mockResolvedValue("Dan Santos");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  it("finds the payment by PayMongo's pay_ id (GSI2) and records the new status", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockResolvedValueOnce({});
    expect(await processRefundEvent(refund, NOW)).toBe("recorded");
    const query = send.mock.calls[0]![0].input;
    expect(query.IndexName).toBe("GSI2");
    expect(query.ExpressionAttributeValues).toEqual({ ":pk": "PAYID#pay_1", ":sk": "PAYMENT" });
    const items = send.mock.calls[1]![0].input.TransactItems;
    expect(items).toHaveLength(1); // a refund that did not fail moves no money in the ledger
    expect(items[0].Update.Key).toEqual({ PK: "PAYMENT#p1", SK: "META" });
  });
  it("a refund of a payment we do not know is acknowledged", async () => {
    send.mockResolvedValueOnce({ Items: [] });
    expect(await processRefundEvent(refund, NOW)).toBe("unknown_payment");
    expect(send).toHaveBeenCalledTimes(1);
  });
  it("a payment that is not settled yet (the worker is still deciding) is left alone", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockRejectedValueOnce(canceled(F));
    expect(await processRefundEvent(refund, NOW)).toBe("ignored");
  });
  it("a failed refund is recorded and logged loudly", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockResolvedValueOnce({});
    expect(await processRefundEvent({ ...refund, status: "failed" }, NOW)).toBe("recorded");
    expect(console.error).toHaveBeenCalled();
  });
  it("12k: a sent refund that FAILED takes the money back off the org's refunds, in the same transaction", async () => {
    const payment = { paymentId: "p1", orgId: "o1", userId: "u1", eventId: "e1", amountCents: 15000, refundReason: "student_cancel" };
    send.mockResolvedValueOnce({ Items: [payment] }).mockResolvedValueOnce({});
    expect(await processRefundEvent({ ...refund, status: "failed" }, NOW)).toBe("recorded");
    const items = send.mock.calls[1]![0].input.TransactItems;
    expect(items).toHaveLength(3);
    expect(items[0].Update.ConditionExpression).toBe("#status = :refunded"); // only a refund recorded as sent, once
    expect(items[1].Put.Item).toMatchObject({ PK: "ORGMONEY#o1", flow: "reversed", amountCents: 15000, reason: "student_cancel", userName: "Dan Santos", eventTitle: "Intramurals Night" });
    expect(items[2].Update.ExpressionAttributeNames["#sum"]).toBe("outCents");
    expect(items[2].Update.ExpressionAttributeValues[":amount"]).toBe(-15000);
  });
  it("a change that conflicts with another writer is thrown so PayMongo retries", async () => {
    send.mockResolvedValueOnce({ Items: [{ paymentId: "p1" }] }).mockRejectedValueOnce(canceled("TransactionConflict"));
    await expect(processRefundEvent(refund, NOW)).rejects.toThrow();
  });
  it("a real failure is thrown so PayMongo retries", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(processRefundEvent(refund, NOW)).rejects.toThrow("throttled");
  });
});

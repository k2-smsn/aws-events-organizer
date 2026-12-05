import { beforeEach, describe, expect, it, vi } from "vitest";

// A scripted fake of DynamoDB (same idea as recall-run.test.ts) and of PayMongo's refund call.
const send = vi.hoisted(() => vi.fn());
const syncSoldOut = vi.hoisted(() => vi.fn());
const readEventTitle = vi.hoisted(() => vi.fn());
const readOrgName = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/db")>()),
  ddb: { send },
}));
vi.mock("../src/lib/sold-out", () => ({ syncSoldOut }));
vi.mock("../src/lib/event-title", () => ({ readEventTitle }));
vi.mock("../src/lib/org-name", () => ({ readOrgName }));
import { PayMongoError } from "../src/lib/paymongo-api";
import { processRefund } from "../src/lib/refund-run";

type Reply = { ok: unknown } | { fail: Error };
const queues: Record<string, Reply[]> = {};
const queue = (kind: string, ...replies: Reply[]) => {
  queues[kind] = replies;
};
const canceled = (...codes: string[]) =>
  Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const condFailed = () => Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
const kindsSeen = () => send.mock.calls.map((c) => c[0].constructor.name);

const NOW = "2030-01-01T00:10:00.000Z";
const sale = { paymentId: "p1", status: "needs_refund", refundKind: "sale", paymongoPaymentId: "pay_1", amountCents: 15000, eventId: "e1", userId: "u1", tierId: "t1", refundReason: "student_cancel" };
const orphan = { ...sale, refundKind: undefined, refundReason: "no_hold" };
const create = vi.fn();
const lookup = vi.fn();

beforeEach(() => {
  send.mockReset();
  syncSoldOut.mockReset();
  readEventTitle.mockReset();
  readEventTitle.mockResolvedValue("Gala");
  readOrgName.mockReset();
  readOrgName.mockResolvedValue("Chess Club");
  create.mockReset();
  lookup.mockReset();
  for (const k of Object.keys(queues)) delete queues[k];
  send.mockImplementation(async (cmd: { constructor: { name: string } }) => {
    const reply = queues[cmd.constructor.name]?.shift();
    if (!reply) throw new Error(`unexpected ${cmd.constructor.name}`);
    if ("fail" in reply) throw reply.fail;
    return reply.ok;
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("processRefund", () => {
  it("a SALE: claims the payment, refunds it in full, records it and gives the seat back", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }); // claim
    queue("TransactWriteCommand", { ok: {} }); // finalize
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await processRefund("p1", "sk_test_x", NOW, create, lookup)).toBe("refunded");
    expect(create).toHaveBeenCalledWith("sk_test_x", { paymongoPaymentId: "pay_1", amountCents: 15000, note: "ticket refund (student_cancel)" });
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "TransactWriteCommand"]);
    const items = send.mock.calls[2]![0].input.TransactItems;
    expect(items).toHaveLength(4); // payment + ticket + tier + the student's note
    expect(items[3].Put.Item).toMatchObject({ PK: "USER#u1", kind: "refund_sent", body: "Your refund of PHP 150.00 for Gala was sent. It can take a few days to show in your account.", eventId: "e1" });
    expect(readEventTitle).toHaveBeenCalledWith("e1");
    expect(syncSoldOut).toHaveBeenCalledWith("e1");
  });

  it("a SALE whose event title cannot be read still records the refund, with the plain wording", async () => {
    readEventTitle.mockResolvedValueOnce(undefined);
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await processRefund("p1", "sk_test_x", NOW, create, lookup)).toBe("refunded");
    expect(send.mock.calls[2]![0].input.TransactItems[3].Put.Item.body).toBe("Your refund of PHP 150.00 for the event was sent. It can take a few days to show in your account.");
  });

  it("a MEMBERSHIP fee: the payment is refunded and the membership ends in the same transaction, no seat to give back", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, refundKind: "membership", orgId: "o1", eventId: undefined, tierId: undefined, refundReason: "membership_refund" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "succeeded" });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("refunded");
    const items = send.mock.calls[2]![0].input.TransactItems;
    expect(items).toHaveLength(3);
    expect(items[1].Update.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    // 12e: the student's note names the org (read best effort) and the amount
    expect(items[2].Put.Item).toMatchObject({ kind: "fee_refund_sent", body: expect.stringContaining("PHP 150.00 for Chess Club") });
    expect(readOrgName).toHaveBeenCalledWith("o1");
    expect(create).toHaveBeenCalledWith("sk", { paymongoPaymentId: "pay_1", amountCents: 15000, note: "membership fee refund (membership_refund)" });
    expect(syncSoldOut).not.toHaveBeenCalled();
    expect(readEventTitle).not.toHaveBeenCalled();
  });

  it("an ORPHAN payment (also: one flagged before kinds existed) only changes the payment: no seat, no sold-out refresh", async () => {
    queue("GetCommand", { ok: { Item: orphan } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "succeeded" });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("refunded");
    expect(send.mock.calls[2]![0].input.TransactItems).toHaveLength(1);
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it.each(["pending", "processing", "succeeded"])("PayMongo status %s counts as accepted", async (status) => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("refunded");
  });

  it("nothing to do for a payment that is gone, paid, already refunded or not waiting", async () => {
    for (const item of [undefined, { ...sale, status: "paid" }, { ...sale, status: "refunded" }, { ...sale, status: "refund_failed" }]) {
      queue("GetCommand", { ok: { Item: item } });
      expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("skipped");
    }
    expect(create).not.toHaveBeenCalled();
  });

  it("PayMongo reports the refund as failed: refund_failed, a person must look, no seat back", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, mark failed
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "failed" });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("failed");
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "UpdateCommand"]);
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues).toMatchObject({ ":refundId": "ref_1", ":refundStatus": "failed" });
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it("no PayMongo payment id AND no checkout session on record: refund_failed, PayMongo is never called", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, paymongoPaymentId: undefined } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("failed");
    expect(create).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
  });

  it("no pay id but a checkout session: the id is looked up, stored, and the refund goes ahead", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, paymongoPaymentId: undefined, checkoutSessionId: "cs_1" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, store the id
    queue("TransactWriteCommand", { ok: {} });
    lookup.mockResolvedValueOnce("pay_found");
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("refunded");
    expect(lookup).toHaveBeenCalledWith("sk", "cs_1");
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues).toMatchObject({ ":pmPaymentId": "pay_found", ":gsi2pk": "PAYID#pay_found" });
    expect(create).toHaveBeenCalledWith("sk", expect.objectContaining({ paymongoPaymentId: "pay_found" }));
  });

  it("a checkout session that lists no payment yet is retried, with the reason left on the payment", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, paymongoPaymentId: undefined, checkoutSessionId: "cs_1" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, error note
    lookup.mockResolvedValueOnce(null);
    await expect(processRefund("p1", "sk", NOW, create, lookup)).rejects.toThrow("does not list a payment");
    expect(create).not.toHaveBeenCalled();
  });

  it("PayMongo refusing the session lookup is retried too", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, paymongoPaymentId: undefined, checkoutSessionId: "cs_1" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} });
    lookup.mockRejectedValueOnce(new PayMongoError("refused (404)", "resource_not_found"));
    await expect(processRefund("p1", "sk", NOW, create, lookup)).rejects.toThrow("refused (404)");
  });

  it("PayMongo says it was already refunded (a retry after a lost answer): recorded as refunded, no second refund", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, status: "refunding" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockRejectedValueOnce(new PayMongoError("too much", "refund_amount_exceeds_payment"));
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("refunded");
    const payment = send.mock.calls[2]![0].input.TransactItems[0].Update;
    expect(payment.ExpressionAttributeValues[":refundStatus"]).toBe("already_refunded");
    expect(payment.ExpressionAttributeValues).not.toHaveProperty(":refundId");
  });

  it("any other PayMongo error leaves a note on the payment and is thrown so the queue retries", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, error note
    create.mockRejectedValueOnce(new PayMongoError("PayMongo refused the refund (404): payment_not_found", "payment_not_found"));
    await expect(processRefund("p1", "sk", NOW, create, lookup)).rejects.toThrow("payment_not_found");
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "UpdateCommand"]);
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues[":message"]).toContain("payment_not_found");
  });

  it("another worker holds the claim: thrown so the queue tries again later", async () => {
    queue("GetCommand", { ok: { Item: sale } }, { ok: { Item: { ...sale, status: "refunding" } } });
    queue("UpdateCommand", { fail: condFailed() });
    await expect(processRefund("p1", "sk", NOW, create, lookup)).rejects.toThrow("already in progress");
    expect(create).not.toHaveBeenCalled();
  });

  it("settled between the read and the claim: skipped", async () => {
    queue("GetCommand", { ok: { Item: sale } }, { ok: { Item: { ...sale, status: "refunded" } } });
    queue("UpdateCommand", { fail: condFailed() });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("skipped");
  });

  it("the claim treats an older refunding as stale (a dead worker) using the clock it is given", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, status: "refunding" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    await processRefund("p1", "sk", NOW, create, lookup);
    expect(send.mock.calls[1]![0].input.ExpressionAttributeValues[":staleBefore"]).toBe("2030-01-01T00:09:15.000Z");
  });

  it("recording: the payment already recorded by someone else is fine", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { fail: canceled("ConditionalCheckFailed", "None", "None") });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("refunded");
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "TransactWriteCommand"]);
  });

  it("recording: a ticket or tier in an unexpected state still marks the PAYMENT refunded (the money is gone)", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { fail: canceled("None", "ConditionalCheckFailed", "None") }, { ok: {} });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    expect(await processRefund("p1", "sk", NOW, create, lookup)).toBe("refunded");
    expect(send.mock.calls[3]![0].input.TransactItems).toHaveLength(1);
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it("a real DynamoDB failure while recording is thrown", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { fail: new Error("throttled") });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    await expect(processRefund("p1", "sk", NOW, create, lookup)).rejects.toThrow("throttled");
  });
});

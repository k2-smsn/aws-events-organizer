import { beforeEach, describe, expect, it, vi } from "vitest";

// A scripted fake of DynamoDB (same idea as recall-run.test.ts) and of PayMongo's refund calls.
const send = vi.hoisted(() => vi.fn());
const syncSoldOut = vi.hoisted(() => vi.fn());
const readEventTitle = vi.hoisted(() => vi.fn());
const readOrgName = vi.hoisted(() => vi.fn());
const readUserName = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../../src/lib/events/sold-out", () => ({ syncSoldOut }));
vi.mock("../../../src/lib/events/event-title", () => ({ readEventTitle }));
vi.mock("../../../src/lib/orgs/org-name", () => ({ readOrgName }));
vi.mock("../../../src/lib/account/user-name", () => ({ readUserName }));
import { PayMongoError } from "../../../src/lib/payments/paymongo-api";
import { MAX_REFUND_ATTEMPTS } from "../../../src/lib/payments/refund-items";
import { processRefund } from "../../../src/lib/payments/refund-run";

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
const list = vi.fn();
const run = (secretKey = "sk") => processRefund("p1", secretKey, NOW, { create, lookup, list });

beforeEach(() => {
  send.mockReset();
  syncSoldOut.mockReset();
  readEventTitle.mockReset();
  readEventTitle.mockResolvedValue("Gala");
  readOrgName.mockReset();
  readOrgName.mockResolvedValue("Chess Club");
  readUserName.mockReset();
  readUserName.mockResolvedValue("Dan Santos");
  create.mockReset();
  lookup.mockReset();
  list.mockReset();
  list.mockResolvedValue([]); // PayMongo has no refund for the payment yet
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
  it("a SALE: claims the payment, checks PayMongo has no refund yet, refunds it in full, records it and gives the ticket back", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }); // claim
    queue("TransactWriteCommand", { ok: {} }); // finalize
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await run("sk_test_x")).toBe("refunded");
    expect(list).toHaveBeenCalledWith("sk_test_x", "pay_1");
    expect(create).toHaveBeenCalledWith("sk_test_x", { paymongoPaymentId: "pay_1", amountCents: 15000, note: "ticket refund (student_cancel)" });
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "TransactWriteCommand"]);
    const items = send.mock.calls[2]![0].input.TransactItems;
    expect(items).toHaveLength(4); // payment + ticket + tier + the student's note
    expect(items[0].Update.ExpressionAttributeValues).toMatchObject({ ":refundId": "ref_1", ":refundStatus": "pending" });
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
    expect(await run()).toBe("refunded");
    expect(send.mock.calls[2]![0].input.TransactItems[3].Put.Item.body).toBe("Your refund of PHP 150.00 for the event was sent. It can take a few days to show in your account.");
  });

  it("a MEMBERSHIP fee: the payment is refunded and the membership ends in the same transaction, no ticket to give back", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, refundKind: "membership", purpose: "membership", orgId: "o1", eventId: undefined, tierId: undefined, refundReason: "membership_refund" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "succeeded" });
    expect(await run()).toBe("refunded");
    const items = send.mock.calls[2]![0].input.TransactItems;
    expect(items).toHaveLength(5); // payment, member, note + the org's ledger line and totals (12k)
    expect(items[3].Put.Item).toMatchObject({ PK: "ORGMONEY#o1", flow: "out", amountCents: 15000, purpose: "membership", reason: "membership_refund", userName: "Dan Santos" });
    expect(items[1].Update.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    // 12e: the student's note names the org (read best effort) and the amount
    expect(items[2].Put.Item).toMatchObject({ kind: "fee_refund_sent", body: expect.stringContaining("PHP 150.00 for Chess Club") });
    expect(readOrgName).toHaveBeenCalledWith("o1");
    expect(create).toHaveBeenCalledWith("sk", { paymongoPaymentId: "pay_1", amountCents: 15000, note: "membership fee refund (membership_refund)" });
    expect(syncSoldOut).not.toHaveBeenCalled();
    expect(readEventTitle).not.toHaveBeenCalled();
  });

  it("an ORPHAN payment (also: one flagged before kinds existed) only changes the payment: no ticket, no sold-out refresh", async () => {
    queue("GetCommand", { ok: { Item: orphan } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "succeeded" });
    expect(await run()).toBe("refunded");
    expect(send.mock.calls[2]![0].input.TransactItems).toHaveLength(1);
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it.each(["pending", "processing", "succeeded"])("PayMongo status %s counts as accepted", async (status) => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status });
    expect(await run()).toBe("refunded");
  });

  it("nothing to do for a payment that is gone, paid, already refunded or not waiting", async () => {
    for (const item of [undefined, { ...sale, status: "paid" }, { ...sale, status: "refunded" }, { ...sale, status: "refund_failed" }]) {
      queue("GetCommand", { ok: { Item: item } });
      expect(await run()).toBe("skipped");
    }
    expect(create).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("PayMongo reports the refund as failed: refund_failed, a person must look, no ticket back", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, mark failed
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "failed" });
    expect(await run()).toBe("failed");
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "UpdateCommand"]);
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues).toMatchObject({ ":refundId": "ref_1", ":refundStatus": "failed" });
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it("no PayMongo payment id AND no checkout session on record: refund_failed, PayMongo is never called", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, paymongoPaymentId: undefined } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} });
    expect(await run()).toBe("failed");
    expect(create).not.toHaveBeenCalled();
    expect(lookup).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("no pay id but a checkout session: the id is looked up, stored, and the refund goes ahead", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, paymongoPaymentId: undefined, checkoutSessionId: "cs_1" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, store the id
    queue("TransactWriteCommand", { ok: {} });
    lookup.mockResolvedValueOnce("pay_found");
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await run()).toBe("refunded");
    expect(lookup).toHaveBeenCalledWith("sk", "cs_1");
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues).toMatchObject({ ":pmPaymentId": "pay_found", ":gsi2pk": "PAYID#pay_found" });
    expect(list).toHaveBeenCalledWith("sk", "pay_found");
    expect(create).toHaveBeenCalledWith("sk", expect.objectContaining({ paymongoPaymentId: "pay_found" }));
  });

  it("a checkout session that lists no payment yet: a try for the sweeper to repeat, with the reason left on the payment", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, paymongoPaymentId: undefined, checkoutSessionId: "cs_1" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, error note
    lookup.mockResolvedValueOnce(null);
    expect(await run()).toBe("retry");
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues[":message"]).toContain("does not list a payment");
    expect(create).not.toHaveBeenCalled();
  });

  it("PayMongo does not know the checkout session's payment (404 resource_not_found): refund_failed at once", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, paymongoPaymentId: undefined, checkoutSessionId: "cs_1" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, mark failed
    lookup.mockRejectedValueOnce(new PayMongoError("refused (404): resource_not_found: No such checkout session", "resource_not_found"));
    expect(await run()).toBe("failed");
    const failed = send.mock.calls[2]![0].input;
    expect(failed.ExpressionAttributeValues).toMatchObject({ ":failed": "refund_failed", ":reason": expect.stringContaining("No such checkout session") });
  });

  // ---- 12k: the org's money ledger ----

  it("12k: a refunded SALE is counted out in the org's ledger, in the same transaction, with the cause", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, orgId: "o1" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await run()).toBe("refunded");
    const items = send.mock.calls[2]![0].input.TransactItems;
    expect(items).toHaveLength(6); // payment, ticket, tier, note, ledger line, totals
    expect(items[4].Put.Item).toMatchObject({ PK: "ORGMONEY#o1", flow: "out", amountCents: 15000, purpose: "ticket", reason: "student_cancel", userName: "Dan Santos", eventTitle: "Gala", eventId: "e1" });
    expect(items[5].Update.ExpressionAttributeNames["#sum"]).toBe("outCents");
    expect(items[5].Update.ExpressionAttributeValues[":amount"]).toBe(15000);
  });

  it("12k: a refunded ORPHAN ticket payment is counted out with its reason and the event's title", async () => {
    queue("GetCommand", { ok: { Item: { ...orphan, orgId: "o1" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "succeeded" });
    expect(await run()).toBe("refunded");
    const items = send.mock.calls[2]![0].input.TransactItems;
    expect(items).toHaveLength(3);
    expect(items[1].Put.Item).toMatchObject({ flow: "out", reason: "no_hold", eventTitle: "Gala" });
  });

  it("12k: a conflict with another refund of the same org (both add to its totals) is sent again: the ticket is still given back", async () => {
    const conflict = canceled("None", "None", "None", "None", "None", "TransactionConflict");
    queue("GetCommand", { ok: { Item: { ...sale, orgId: "o1" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { fail: conflict }, { ok: {} });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await run()).toBe("refunded");
    expect(send.mock.calls[3]![0].input.TransactItems).toHaveLength(6);
    expect(syncSoldOut).toHaveBeenCalledWith("e1");
  });

  it("12k: a conflict that lasts is a failed try (the next try records the refund), never the payment-only fallback", async () => {
    const conflict = canceled("None", "None", "None", "None", "None", "TransactionConflict");
    queue("GetCommand", { ok: { Item: { ...sale, orgId: "o1" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, error note
    queue("TransactWriteCommand", { fail: conflict }, { fail: conflict }, { fail: conflict }, { fail: conflict });
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await run()).toBe("retry");
    expect(kindsSeen().filter((k) => k === "TransactWriteCommand")).toHaveLength(4);
  });

  it("12k: the payment-only fallback still counts the money out", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, orgId: "o1" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { fail: canceled("None", "ConditionalCheckFailed", "None", "None", "None", "None") }, { ok: {} });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    expect(await run()).toBe("refunded");
    const items = send.mock.calls[3]![0].input.TransactItems;
    expect(items).toHaveLength(3);
    expect(items[1].Put.Item.flow).toBe("out");
  });

  it("12k: a refund that FAILS moves no money: no ledger line", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, orgId: "o1" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, mark failed
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "failed" });
    expect(await run()).toBe("failed");
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "UpdateCommand"]);
  });

  // ---- 12h: never twice, and never stuck ----

  it("PayMongo already has an accepted refund (an earlier try's answer was lost): it is recorded, no second refund is made", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, status: "refunding", refundClaimedAt: "2030-01-01T00:00:00.000Z", refundAttempts: 1 } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    list.mockResolvedValueOnce([{ refundId: "ref_0", status: "processing" }]);
    expect(await run()).toBe("refunded");
    expect(create).not.toHaveBeenCalled();
    expect(send.mock.calls[2]![0].input.TransactItems[0].Update.ExpressionAttributeValues).toMatchObject({ ":refundId": "ref_0", ":refundStatus": "processing" });
  });

  it("only a FAILED refund at PayMongo: a new one is made", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    list.mockResolvedValueOnce([{ refundId: "ref_0", status: "failed" }]);
    create.mockResolvedValueOnce({ refundId: "ref_1", status: "pending" });
    expect(await run()).toBe("refunded");
    expect(create).toHaveBeenCalledTimes(1);
  });

  it.each(["refund_amount_exceeds_payment", "parameter_above_maximum", "resource_pending_state", "resource_processing_state"])(
    "PayMongo refuses with %s and now lists a refund: that refund is recorded",
    async (code) => {
      queue("GetCommand", { ok: { Item: sale } });
      queue("UpdateCommand", { ok: {} });
      queue("TransactWriteCommand", { ok: {} });
      list.mockResolvedValueOnce([]).mockResolvedValueOnce([{ refundId: "ref_0", status: "pending" }]);
      create.mockRejectedValueOnce(new PayMongoError("refused", code));
      expect(await run()).toBe("refunded");
      expect(list).toHaveBeenCalledTimes(2);
      expect(send.mock.calls[2]![0].input.TransactItems[0].Update.ExpressionAttributeValues[":refundId"]).toBe("ref_0");
    }
  );

  it("a refusal is never taken as proof on its own: PayMongo still lists no refund, so it is a failed try (never marked refunded)", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, error note
    create.mockRejectedValueOnce(new PayMongoError("refused (400): parameter_above_maximum", "parameter_above_maximum"));
    expect(await run()).toBe("retry");
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "UpdateCommand"]);
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues[":message"]).toContain("parameter_above_maximum");
  });

  it("PayMongo down (or our key gone): the reason is left on the payment, it stays claimed, and nothing is thrown (the sweeper retries)", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, error note
    list.mockRejectedValueOnce(new PayMongoError("PayMongo refused the refund list (401): api_key_not_found", "api_key_not_found"));
    expect(await run()).toBe("retry");
    expect(send.mock.calls[2]![0].input.UpdateExpression).toBe("SET #lastError = :message, #updatedAt = :now");
    expect(create).not.toHaveBeenCalled();
  });

  it("PayMongo does not know the payment (404 resource_not_found): refund_failed at once, no retries", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, mark failed
    create.mockRejectedValueOnce(new PayMongoError("PayMongo refused the refund (404): resource_not_found: No such payment with id pay_1.", "resource_not_found"));
    expect(await run()).toBe("failed");
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues).toMatchObject({ ":failed": "refund_failed", ":reason": expect.stringContaining("No such payment") });
  });

  it(`the try numbered ${MAX_REFUND_ATTEMPTS} that fails gives up: refund_failed with the last reason`, async () => {
    queue("GetCommand", { ok: { Item: { ...sale, status: "refunding", refundClaimedAt: "2030-01-01T00:00:00.000Z", refundAttempts: MAX_REFUND_ATTEMPTS - 1 } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, mark failed
    create.mockRejectedValueOnce(new Error("PayMongo timed out"));
    expect(await run()).toBe("failed");
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues[":reason"]).toBe(`gave up after ${MAX_REFUND_ATTEMPTS} tries: PayMongo timed out`);
  });

  it("tries that never finished (timeouts) still end: past the last try it gives up before calling PayMongo", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, status: "refunding", refundClaimedAt: "2030-01-01T00:00:00.000Z", refundAttempts: MAX_REFUND_ATTEMPTS, lastRefundError: "timed out" } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, mark failed
    expect(await run()).toBe("failed");
    expect(list).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(send.mock.calls[2]![0].input.ExpressionAttributeValues[":reason"]).toBe(`gave up after ${MAX_REFUND_ATTEMPTS} tries: timed out`);
  });

  it("the try before the last that fails is still only a try", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, status: "refunding", refundClaimedAt: "2030-01-01T00:00:00.000Z", refundAttempts: MAX_REFUND_ATTEMPTS - 2 } } });
    queue("UpdateCommand", { ok: {} }, { ok: {} });
    create.mockRejectedValueOnce(new Error("PayMongo timed out"));
    expect(await run()).toBe("retry");
  });

  it("a failure to even mark the refund failed is thrown (the queue retries the message)", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }, { fail: new Error("throttled") });
    create.mockRejectedValueOnce(new PayMongoError("404", "resource_not_found"));
    await expect(run()).rejects.toThrow("throttled");
  });

  it("another worker holds a fresh claim: skipped (if it dies, the sweeper finds its claim later)", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { fail: condFailed() });
    expect(await run()).toBe("skipped");
    expect(create).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  it("the claim treats an older refunding as stale (a dead worker) using the clock it is given, and lists the payment by claim time", async () => {
    queue("GetCommand", { ok: { Item: { ...sale, status: "refunding" } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    await run();
    expect(send.mock.calls[1]![0].input.ExpressionAttributeValues).toMatchObject({
      ":staleBefore": "2030-01-01T00:09:15.000Z",
      ":gsi1pk": "PAYMENTS#refunding",
      ":gsi1sk": `${NOW}#p1`,
    });
  });

  it("recording: the payment already recorded by someone else is fine", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { fail: canceled("ConditionalCheckFailed", "None", "None") });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    expect(await run()).toBe("refunded");
    expect(kindsSeen()).toEqual(["GetCommand", "UpdateCommand", "TransactWriteCommand"]);
  });

  it("recording: a ticket or tier in an unexpected state still marks the PAYMENT refunded (the money is gone)", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { fail: canceled("None", "ConditionalCheckFailed", "None") }, { ok: {} });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    expect(await run()).toBe("refunded");
    expect(send.mock.calls[3]![0].input.TransactItems).toHaveLength(1);
    expect(syncSoldOut).not.toHaveBeenCalled();
  });

  it("recording fails after PayMongo accepted: a failed try, and the next try records the refund PayMongo lists (no second refund)", async () => {
    queue("GetCommand", { ok: { Item: sale } });
    queue("UpdateCommand", { ok: {} }, { ok: {} }); // claim, error note
    queue("TransactWriteCommand", { fail: new Error("throttled") });
    create.mockResolvedValueOnce({ refundId: "r", status: "pending" });
    expect(await run()).toBe("retry");

    send.mockClear();
    queue("GetCommand", { ok: { Item: { ...sale, status: "refunding", refundClaimedAt: "2030-01-01T00:00:00.000Z", refundAttempts: 1 } } });
    queue("UpdateCommand", { ok: {} });
    queue("TransactWriteCommand", { ok: {} });
    list.mockResolvedValueOnce([{ refundId: "r", status: "pending" }]);
    expect(await run()).toBe("refunded");
    expect(create).toHaveBeenCalledTimes(1);
  });
});

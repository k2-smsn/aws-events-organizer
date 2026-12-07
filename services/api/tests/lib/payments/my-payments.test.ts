import { describe, expect, it } from "vitest";
import { isOwnCursor, MY_PAYMENTS_CURSOR, myPaymentsQuery, rowStatus, toPaymentRow } from "../../../src/lib/payments/my-payments";

// 12e: the student's payment history (the query and the rows).
const NOW = "2030-12-10T00:00:00.000Z";

describe("myPaymentsQuery", () => {
  it("reads the caller's own GSI3 partition, newest first, one page", () => {
    const q = myPaymentsQuery({ userId: "u1", limit: 20 });
    expect(q).toMatchObject({ IndexName: "GSI3", KeyConditionExpression: "#pk = :pk", ExpressionAttributeValues: { ":pk": "MYPAY#u1" }, ScanIndexForward: false, Limit: 20 });
    expect(q).not.toHaveProperty("ExclusiveStartKey");
    const next = myPaymentsQuery({ userId: "u1", limit: 5, startKey: { PK: "a", SK: "b", GSI3PK: "MYPAY#u1", GSI3SK: "c" } });
    expect(next.ExclusiveStartKey).toEqual({ PK: "a", SK: "b", GSI3PK: "MYPAY#u1", GSI3SK: "c" });
  });
  it("a cursor holds the table key and the GSI3 key, and must point into the caller's own partition", () => {
    expect(MY_PAYMENTS_CURSOR).toEqual(["PK", "SK", "GSI3PK", "GSI3SK"]);
    expect(isOwnCursor({ GSI3PK: "MYPAY#u1" }, "u1")).toBe(true);
    expect(isOwnCursor({ GSI3PK: "MYPAY#u2" }, "u1")).toBe(false);
    expect(isOwnCursor({ GSI3PK: "HOLD#e1" }, "u1")).toBe(false);
  });
});

describe("rowStatus", () => {
  it("paid, refunded, and everything on the way to a refund (a failed refund waits for a person) is refund_pending", () => {
    expect(rowStatus("paid")).toBe("paid");
    expect(rowStatus("refunded")).toBe("refunded");
    for (const s of ["needs_refund", "refunding", "refund_failed"]) expect(rowStatus(s), s).toBe("refund_pending");
  });
});

describe("toPaymentRow", () => {
  const ticket = { paymentId: "p1", eventId: "e1", orgId: "o1", userId: "u1", amountCents: 15000, currency: "PHP", status: "paid", paidAt: "2030-12-01T00:00:00.000Z", GSI3SK: "2030-12-01T00:00:00.000Z#p1" };
  const fee = { paymentId: "p2", purpose: "membership", orgId: "o1", userId: "u1", amountCents: 25000, currency: "PHP", status: "paid", paidAt: "2030-12-05T00:00:00.000Z", refundableUntil: "2031-01-02T00:00:00.000Z", GSI3SK: "2030-12-05T00:00:00.000Z#p2" };

  it("a ticket: its event, no window, never refundable here (tickets are cancelled on the ticket)", () => {
    expect(toPaymentRow(ticket, "Gala", NOW)).toEqual({
      paymentId: "p1",
      kind: "ticket",
      amountCents: 15000,
      currency: "PHP",
      status: "paid",
      paidAt: "2030-12-01T00:00:00.000Z",
      refundedAt: null,
      orgId: "o1",
      eventId: "e1",
      title: "Gala",
      refundableUntil: null,
      canRefund: false,
    });
  });
  it("a fee inside its window can be refunded; after it, or once refunded, not", () => {
    expect(toPaymentRow(fee, "Chess Club", NOW)).toMatchObject({ kind: "membership", eventId: null, title: "Chess Club", refundableUntil: "2031-01-02T00:00:00.000Z", canRefund: true });
    expect(toPaymentRow(fee, null, "2031-02-01T00:00:00.000Z").canRefund).toBe(false);
    expect(toPaymentRow({ ...fee, status: "refunded", refundedAt: "2030-12-06T00:00:00.000Z" }, null, NOW)).toMatchObject({ status: "refunded", refundedAt: "2030-12-06T00:00:00.000Z", canRefund: false, title: null });
  });
  it("a payment refunded on arrival has no paidAt: the arrival time comes from its history key", () => {
    const orphan = { ...ticket, status: "needs_refund", paidAt: undefined, GSI3SK: "2030-12-02T00:00:00.000Z#p1" };
    expect(toPaymentRow(orphan, "Gala", NOW)).toMatchObject({ status: "refund_pending", paidAt: "2030-12-02T00:00:00.000Z" });
  });
});

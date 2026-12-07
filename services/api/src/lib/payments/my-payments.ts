import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import { feeRefundOpen } from "../membership/fee-refund";
import { myPaymentsPk } from "../core/keys";
import { purposeOf, type PaymentPurpose } from "./payment-rules";

type Item = Record<string, unknown>;

// A student's payment history: GET /me/payments lists every payment whose money arrived, tickets and membership fees, newest
// first, from the GSI3 partition MYPAY#userId, see myPaymentGsi3 in keys.ts. A checkout that was opened but never paid is
// not in it, and neither are payments made before this history existed.

// One page of the caller's payments, newest first. A cursor holds the table key plus the GSI3 key.
export const MY_PAYMENTS_CURSOR = ["PK", "SK", "GSI3PK", "GSI3SK"];
export const myPaymentsQuery = (p: { userId: string; limit: number; startKey?: Record<string, string> }): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI3",
  KeyConditionExpression: "#pk = :pk",
  ExpressionAttributeNames: { "#pk": "GSI3PK" },
  ExpressionAttributeValues: { ":pk": myPaymentsPk(p.userId) },
  ScanIndexForward: false,
  Limit: p.limit,
  ...(p.startKey && { ExclusiveStartKey: p.startKey }),
});

// A cursor must point into the caller's OWN partition (a cursor is client input).
export const isOwnCursor = (cursor: Record<string, string>, userId: string): boolean => cursor.GSI3PK === myPaymentsPk(userId);

// What the student sees of a payment's state. A refund that went wrong (refund_failed) waits for a person, so to the student it
// is still on its way.
export type PaymentRowStatus = "paid" | "refund_pending" | "refunded";
export const rowStatus = (status: unknown): PaymentRowStatus => (status === "paid" ? "paid" : status === "refunded" ? "refunded" : "refund_pending");

export type PaymentRow = {
  paymentId: string;
  kind: PaymentPurpose;
  amountCents: number;
  currency: string;
  status: PaymentRowStatus;
  paidAt: string; // when the money arrived
  refundedAt: string | null;
  orgId: string | null;
  eventId: string | null;
  title: string | null; // the event's title (a ticket) or the org's name (a fee); null when it could not be read
  refundableUntil: string | null; // a fee's refund window, null for a ticket or an older fee without one
  canRefund: boolean; // a fee the student can take back now (POST /orgs/{orgId}/membership/refund)
};

// `title` is looked up by the handler (event titles and org names of the page).
export const toPaymentRow = (payment: Item, title: string | null, now: string): PaymentRow => {
  const kind = purposeOf(payment);
  const arrivedAt = typeof payment.GSI3SK === "string" ? payment.GSI3SK.split("#")[0] : "";
  return {
    paymentId: payment.paymentId as string,
    kind,
    amountCents: payment.amountCents as number,
    currency: typeof payment.currency === "string" ? payment.currency : "PHP",
    status: rowStatus(payment.status),
    paidAt: typeof payment.paidAt === "string" ? payment.paidAt : arrivedAt,
    refundedAt: typeof payment.refundedAt === "string" ? payment.refundedAt : null,
    orgId: typeof payment.orgId === "string" ? payment.orgId : null,
    eventId: kind === "ticket" && typeof payment.eventId === "string" ? payment.eventId : null,
    title,
    refundableUntil: kind === "membership" && typeof payment.refundableUntil === "string" ? payment.refundableUntil : null,
    canRefund: feeRefundOpen(payment, now),
  };
};

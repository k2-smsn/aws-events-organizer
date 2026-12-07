import { randomUUID } from "node:crypto";
import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem } from "../core/ddb-types";
import { MONEY_LINE_PREFIX, moneyLineKey, moneyTotalsKey, orgMoneyPk } from "../core/keys";

// The org's money ledger: every peso that came in for the org, a ticket sale or a membership fee, and every peso that went
// back out, a refund, with the cause, so officers see what the org earned and what it lost. It records MONEY MOVING, not who
// clicked what, because the activity log keeps officer actions. Lines are written as two extra items INSIDE the transaction
// that moves the payment's status, pending to paid or needs_refund, refunding to refunded, refunded to refund_failed, so
// each line exists exactly once, however often PayMongo or the queue repeats itself.
// Example: Dan pays PHP 150.00 for Open Lab. That gives an in line of 15000 cents for a ticket, and TOTALS inCents grows by
// 15000. His refund two days later gives an out line with the reason student_cancel, and TOTALS outCents grows by 15000.
// Net: PHP 0.00.
//
// The flow of a line:
// in: money arrived. Also a payment that arrived but could not become a ticket or membership. Its reason says why, and an out
// line follows when it is refunded.
// out: a refund was sent.
// reversed: PayMongo later reported a sent refund as failed. The money stayed, so it counts as not refunded again.
// Amounts are what the student was charged, the payment's amountCents, which is also what a refund returns. PayMongo's own fee
// is not shown.
export type MoneyFlow = "in" | "out" | "reversed";

type Item = Record<string, unknown>;

// Names are best effort (read by the caller): a missing one is left out, never undefined in an item.
export type MoneyNames = { userName?: string; eventTitle?: string };

// The ledger items for one payment moving: the line and the change of the totals. None when the payment names no org, because
// the money must still move, so a missing org skips the ledger instead of failing the work.
// reason: why the money came in without a purchase, needs_refund on arrival, or why it went back out, refundReason.
export const moneyItems = (payment: Item, p: { flow: MoneyFlow; now: string; reason?: string; names?: MoneyNames }): TransactItem[] => {
  const orgId = payment.orgId;
  const amount = payment.amountCents;
  if (typeof orgId !== "string" || !orgId || typeof amount !== "number" || amount <= 0) return [];
  const id = `${p.now}-${randomUUID().replaceAll("-", "").slice(0, 8)}`;
  const membership = payment.purpose === "membership";
  const names = p.names ?? {};
  const line: TransactItem = {
    Put: {
      TableName: TABLE,
      Item: {
        ...moneyLineKey(orgId, id),
        id,
        orgId,
        flow: p.flow,
        amountCents: amount,
        purpose: membership ? "membership" : "ticket",
        paymentId: payment.paymentId as string,
        ...(typeof payment.userId === "string" && { userId: payment.userId }),
        ...(names.userName !== undefined && { userName: names.userName }),
        ...(!membership && typeof payment.eventId === "string" && { eventId: payment.eventId }),
        ...(!membership && names.eventTitle !== undefined && { eventTitle: names.eventTitle }),
        ...(p.reason !== undefined && { reason: p.reason }),
        createdAt: p.now,
      },
      ConditionExpression: "attribute_not_exists(#pk)",
      ExpressionAttributeNames: { "#pk": "PK" },
    },
  };
  // in adds to inCents; out adds to outCents; reversed takes the refund back off outCents. ADD makes the item on first use.
  const field = p.flow === "in" ? "inCents" : "outCents";
  const totals: TransactItem = {
    Update: {
      TableName: TABLE,
      Key: moneyTotalsKey(orgId),
      UpdateExpression: "ADD #sum :amount SET #updatedAt = :now",
      ExpressionAttributeNames: { "#sum": field, "#updatedAt": "updatedAt" },
      ExpressionAttributeValues: { ":amount": p.flow === "reversed" ? -amount : amount, ":now": p.now },
    },
  };
  return [line, totals];
};

// One page of an org's ledger lines, newest first (the TOTALS item is not a line). Consistent: a payment shows the moment it is
// recorded.
export const moneyLinesQuery = (p: { orgId: string; limit: number; startKey?: Record<string, string> }): QueryCommandInput => ({
  TableName: TABLE,
  KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :line)",
  ExpressionAttributeNames: { "#pk": "PK", "#sk": "SK" },
  ExpressionAttributeValues: { ":pk": orgMoneyPk(p.orgId), ":line": MONEY_LINE_PREFIX },
  ScanIndexForward: false,
  ConsistentRead: true,
  Limit: p.limit,
  ...(p.startKey && { ExclusiveStartKey: p.startKey }),
});

export type MoneyTotals = { inCents: number; outCents: number; netCents: number };

// The sums, zero before the first payment.
export const toTotals = (item: Item | undefined): MoneyTotals => {
  const inCents = typeof item?.inCents === "number" ? item.inCents : 0;
  const outCents = typeof item?.outCents === "number" ? item.outCents : 0;
  return { inCents, outCents, netCents: inCents - outCents };
};

export type MoneyLine = {
  id: string;
  at: string;
  flow: MoneyFlow;
  amountCents: number;
  purpose: "ticket" | "membership";
  userName: string | null;
  eventId: string | null;
  eventTitle: string | null;
  reason: string | null;
};

// A line as the API returns it. The payment and user ids stay in the table (for a person tracing a payment), not on screen.
export const toMoneyLine = (item: Item): MoneyLine => ({
  id: item.id as string,
  at: item.createdAt as string,
  flow: item.flow as MoneyFlow,
  amountCents: item.amountCents as number,
  purpose: item.purpose === "membership" ? "membership" : "ticket",
  userName: typeof item.userName === "string" ? item.userName : null,
  eventId: typeof item.eventId === "string" ? item.eventId : null,
  eventTitle: typeof item.eventTitle === "string" ? item.eventTitle : null,
  reason: typeof item.reason === "string" ? item.reason : null,
});

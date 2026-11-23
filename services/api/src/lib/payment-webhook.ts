import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isConditionFailed, isTransactionCanceled, TABLE } from "./db";
import { payIdGsi2, paymentKey } from "./keys";
import { confirmFailure, confirmItems, extraPaymentUpdate, needsRefundUpdate } from "./payment-items";
import { amountMatches, type RefundReason } from "./payment-rules";
import type { PaidEvent, RefundEvent } from "./paymongo-events";
import { refundStatusUpdate } from "./refund-items";
import { syncSoldOut } from "./sold-out";

// What happened to a verified "paid" webhook. Every outcome except a thrown error is answered with 200 (PayMongo must not
// retry it); a thrown error becomes a 500 so PayMongo retries later.
export type PaidOutcome =
  | { outcome: "confirmed" }
  | { outcome: "duplicate" }
  | { outcome: "unknown_payment" }
  | { outcome: "needs_refund"; reason: RefundReason };

const MAX_ATTEMPTS = 6;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
type Item = Record<string, unknown>;

const readPayment = async (paymentId: string): Promise<Item | undefined> =>
  (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(paymentId), ConsistentRead: true }))).Item;

// A payment that was already settled may be reported again: the same pay_ id (a plain duplicate delivery) is nothing to do.
// A DIFFERENT pay_ id means a second charge, which is recorded for the refund step.
const noteDuplicate = async (payment: Item, paid: PaidEvent, now: string): Promise<void> => {
  const known = payment.paymongoPaymentId as string | undefined;
  if (!paid.paymongoPaymentId || !known || known === paid.paymongoPaymentId) return;
  console.error("second payment for an already settled payment", paid.paymentRef, paid.paymongoPaymentId);
  await ddb.send(new UpdateCommand(extraPaymentUpdate({ paymentId: paid.paymentRef, paymongoPaymentId: paid.paymongoPaymentId, now })));
};

const flagForRefund = async (paid: PaidEvent, reason: RefundReason, now: string): Promise<PaidOutcome> => {
  try {
    await ddb.send(
      new UpdateCommand(
        needsRefundUpdate({ paymentId: paid.paymentRef, reason, paymongoPaymentId: paid.paymongoPaymentId, checkoutSessionId: paid.checkoutSessionId, now })
      )
    );
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    return { outcome: "duplicate" }; // someone else settled it meanwhile
  }
  console.error("payment needs a refund", paid.paymentRef, reason);
  return { outcome: "needs_refund", reason };
};

// Turns a verified "paid" webhook into a confirmed ticket (see confirmItems for what changes). Safe to run any number
// of times for the same payment: the payment's own pending -> paid condition lets exactly one run win.
export const processPaidEvent = async (paid: PaidEvent, now: string): Promise<PaidOutcome> => {
  const payment = await readPayment(paid.paymentRef);
  if (!payment) return { outcome: "unknown_payment" };
  if (payment.status !== "pending") {
    await noteDuplicate(payment, paid, now);
    return { outcome: "duplicate" };
  }
  if (!amountMatches(paid, payment)) return flagForRefund(paid, "amount_mismatch", now);

  const items = confirmItems({
    paymentId: paid.paymentRef,
    eventId: payment.eventId as string,
    userId: payment.userId as string,
    tierId: payment.tierId as string,
    paymongoPaymentId: paid.paymongoPaymentId,
    checkoutSessionId: paid.checkoutSessionId,
    now,
  });

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      // The sale may have filled the last tier: refresh the sold-out badge. Best effort, the payment is already safe.
      try {
        await syncSoldOut(payment.eventId as string);
      } catch (err) {
        console.error("syncSoldOut failed", err);
      }
      return { outcome: "confirmed" };
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      const failure = confirmFailure(cancellationCodes(err));
      if (failure === "duplicate") {
        const again = await readPayment(paid.paymentRef);
        if (again) await noteDuplicate(again, paid, now);
        return { outcome: "duplicate" };
      }
      if (failure === "conflict") {
        await sleep(20 * attempt + Math.random() * 40);
        continue;
      }
      if (failure === "counters") console.error("confirm refused: tier counters inconsistent", paid.paymentRef);
      return flagForRefund(paid, failure, now);
    }
  }
  throw new Error("confirm: too many conflicts, PayMongo will retry");
};

// What happened to a refund update from PayMongo.
export type RefundUpdateOutcome = "recorded" | "unknown_payment" | "ignored";

// PayMongo says the status of a refund changed. The payment is found by PayMongo's pay_ id (GSI2 lookup) and only a payment
// we already settled (refunded / refund_failed) is touched. One still being refunded keeps the worker's own answer.
export const processRefundEvent = async (refund: RefundEvent, now: string): Promise<RefundUpdateOutcome> => {
  const lookup = payIdGsi2(refund.paymongoPaymentId);
  const found = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: "GSI2",
      KeyConditionExpression: "#pk = :pk AND #sk = :sk",
      ExpressionAttributeNames: { "#pk": "GSI2PK", "#sk": "GSI2SK" },
      ExpressionAttributeValues: { ":pk": lookup.GSI2PK, ":sk": lookup.GSI2SK },
      Limit: 1,
    })
  );
  const payment = found.Items?.[0];
  if (!payment) return "unknown_payment";
  try {
    await ddb.send(new UpdateCommand(refundStatusUpdate({ paymentId: payment.paymentId as string, refundStatus: refund.status, now })));
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    return "ignored";
  }
  if (refund.status === "failed") console.error("PayMongo reports a refund as FAILED", payment.paymentId);
  return "recorded";
};

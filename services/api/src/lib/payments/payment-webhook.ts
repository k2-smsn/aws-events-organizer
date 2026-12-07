import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../core/db";
import { readEventTitle } from "../events/event-title";
import { payIdGsi2, paymentKey } from "../core/keys";
import type { TransactItem } from "../core/ddb-types";
import { membershipConfirmFailure, membershipConfirmItems } from "../membership/membership-items";
import { confirmFailure, confirmItems, extraPaymentUpdate, NEEDS_REFUND_ITEM, needsRefundItems, needsRefundUpdate } from "./payment-items";
import { amountMatches, purposeOf, type RefundReason } from "./payment-rules";
import type { PaidEvent, RefundEvent } from "./paymongo-events";
import { refundStatusUpdate } from "./refund-items";
import { moneyItems, type MoneyNames } from "./money-ledger";
import { syncSoldOut } from "../events/sold-out";
import { readUserName } from "../account/user-name";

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

// The names on the org's ledger line (12k), and the event's title for the student's note: best effort, read together.
const readNames = async (payment: Item): Promise<MoneyNames> => {
  const [eventTitle, userName] = await Promise.all([
    purposeOf(payment) === "membership" ? Promise.resolve(undefined) : readEventTitle(payment.eventId as string),
    readUserName(payment.userId as string),
  ]);
  return { ...(eventTitle !== undefined && { eventTitle }), ...(userName !== undefined && { userName }) };
};

// The payment is flagged for a refund. A TICKET payment is flagged together with the student's note that it is being refunded;
// a membership payment has no note. Either way the org's ledger lines are in the same transaction (the payment is index 0).
const flagForRefund = async (payment: Item, paid: PaidEvent, reason: RefundReason, names: MoneyNames, now: string): Promise<PaidOutcome> => {
  const flag = { paymentId: paid.paymentRef, userId: payment.userId as string, reason, paymongoPaymentId: paid.paymongoPaymentId, checkoutSessionId: paid.checkoutSessionId, now };
  const { eventTitle } = names;
  // The money did arrive: the org's ledger counts it in (with the reason), and its refund will count it out (12k).
  const money = moneyItems(payment, { flow: "in", now, reason, names });
  try {
    const items =
      purposeOf(payment) === "membership"
        ? [{ Update: needsRefundUpdate(flag) }]
        : needsRefundItems({ ...flag, eventId: payment.eventId as string, ...(eventTitle !== undefined && { eventTitle }) });
    await ddb.send(new TransactWriteCommand({ TransactItems: [...items, ...money] }));
  } catch (err) {
    const settled = isTransactionCanceled(err) && cancellationCodes(err)[NEEDS_REFUND_ITEM.payment] === "ConditionalCheckFailed";
    if (!settled) throw err;
    return { outcome: "duplicate" }; // someone else settled it meanwhile
  }
  console.error("payment needs a refund", paid.paymentRef, reason);
  return { outcome: "needs_refund", reason };
};

// What a payment turns into once it is confirmed: the transaction to run, how to read why it was cancelled, and what to do
// afterwards. One per purpose.
type Flow = {
  items: TransactItem[];
  classify: (codes: readonly (string | undefined)[]) => "duplicate" | "conflict" | RefundReason;
  afterConfirmed: () => Promise<void>;
};

// A ticket: the hold becomes a confirmed ticket, the sale is counted and the student gets a note (see confirmItems). The sold-out badge is refreshed
// afterwards, because the sale may have filled the last tier (best effort: the payment is already safe).
const ticketFlow = (payment: Item, paid: PaidEvent, now: string, eventTitle: string | undefined): Flow => ({
  items: confirmItems({
    paymentId: paid.paymentRef,
    eventId: payment.eventId as string,
    userId: payment.userId as string,
    tierId: payment.tierId as string,
    paymongoPaymentId: paid.paymongoPaymentId,
    checkoutSessionId: paid.checkoutSessionId,
    ...(eventTitle !== undefined && { eventTitle }),
    now,
  }),
  classify: confirmFailure,
  afterConfirmed: async () => {
    try {
      await syncSoldOut(payment.eventId as string);
    } catch (err) {
      console.error("syncSoldOut failed", err);
    }
  },
});

// A membership fee: the member has paid for the term that was charged (see membershipConfirmItems).
const membershipFlow = (payment: Item, paid: PaidEvent, now: string): Flow => ({
  items: membershipConfirmItems({
    paymentId: paid.paymentRef,
    orgId: payment.orgId as string,
    userId: payment.userId as string,
    termId: payment.termId as string,
    termEndsAt: payment.termEndsAt as string,
    paymongoPaymentId: paid.paymongoPaymentId,
    checkoutSessionId: paid.checkoutSessionId,
    now,
  }),
  classify: membershipConfirmFailure,
  afterConfirmed: async () => undefined,
});

// Turns a verified "paid" webhook into what the payment was for: a confirmed ticket or a paid-up membership. Safe to run any
// number of times for the same payment: the payment's own pending -> paid condition lets exactly one run win.
export const processPaidEvent = async (paid: PaidEvent, now: string): Promise<PaidOutcome> => {
  const payment = await readPayment(paid.paymentRef);
  if (!payment) return { outcome: "unknown_payment" };
  if (payment.status !== "pending") {
    await noteDuplicate(payment, paid, now);
    return { outcome: "duplicate" };
  }
  const isMembership = purposeOf(payment) === "membership";
  const names = await readNames(payment);
  const { eventTitle } = names;
  if (!amountMatches(paid, payment)) return flagForRefund(payment, paid, "amount_mismatch", names, now);

  const flow = isMembership ? membershipFlow(payment, paid, now) : ticketFlow(payment, paid, now, eventTitle);
  // The org's ledger: the money came in (12k). Appended after the purpose's own items, so their positions stay the same.
  const items = [...flow.items, ...moneyItems(payment, { flow: "in", now, names })];

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      await flow.afterConfirmed();
      return { outcome: "confirmed" };
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      const failure = flow.classify(cancellationCodes(err));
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
      return flagForRefund(payment, paid, failure, names, now);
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
  // A refund we recorded as sent that PayMongo now reports FAILED: the money stayed, so the org's ledger takes it back off the
  // refunds (12k), in the same transaction as the status change (refunded -> refund_failed happens once).
  const update = { Update: refundStatusUpdate({ paymentId: payment.paymentId as string, refundStatus: refund.status, now }) };
  const money =
    refund.status === "failed"
      ? moneyItems(payment, { flow: "reversed", now, ...(typeof payment.refundReason === "string" && { reason: payment.refundReason }), names: await readNames(payment) })
      : [];
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: [update, ...money] }));
  } catch (err) {
    if (!isTransactionCanceled(err) || cancellationCodes(err)[0] !== "ConditionalCheckFailed") throw err;
    return "ignored";
  }
  if (refund.status === "failed") console.error("PayMongo reports a refund as FAILED", payment.paymentId);
  return "recorded";
};

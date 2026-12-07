import { GetCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isConditionFailed, isTransactionCanceled, TABLE } from "../core/db";
import { readEventTitle } from "../events/event-title";
import { readOrgName } from "../orgs/org-name";
import { paymentKey } from "../core/keys";
import { acceptedRefund, createRefund, fetchSessionPaymentId, isRefundRefused, isUnknownPayment, listRefunds, type ExistingRefund } from "./paymongo-api";
import type { TransactItem } from "../core/ddb-types";
import { claimUpdate, FINALIZE_ITEM, kindOf, MAX_REFUND_ATTEMPTS, membershipRefundedItems, paymentIdFoundUpdate, paymentOnlyRefundedItems, refundErrorNote, refundFailedUpdate, saleRefundedItems, STALE_CLAIM_MS } from "./refund-items";
import { moneyItems } from "./money-ledger";
import { syncSoldOut } from "../events/sold-out";
import { readUserName } from "../account/user-name";

// What one run of the worker did with one payment.
//   refunded = PayMongo accepted the refund (or already had one) and our records now say so
//   failed   = PayMongo reports the refund failed, does not know the payment, or the last try failed: a person must look
//              (status refund_failed)
//   retry    = this try failed; the payment stays claimed and the sweeper queues it again later (12h)
//   skipped  = nothing to do (already refunded, not waiting for a refund, another worker is on it, or it vanished)
export type RefundOutcome = "refunded" | "failed" | "retry" | "skipped";

type Item = Record<string, unknown>;

// The PayMongo calls, replaceable in tests.
export type RefundCalls = { create: typeof createRefund; lookup: typeof fetchSessionPaymentId; list: typeof listRefunds };
const PAYMONGO: RefundCalls = { create: createRefund, lookup: fetchSessionPaymentId, list: listRefunds };

// The transaction that records a refund on our side, by what the payment was for (see refund-items.ts for each).
// `name` is what the student's note names: the event's title for a sale, the org's name for a membership fee (best effort).
const finalizeItems = (payment: Item, refund: { refundId: string | null; refundStatus: string }, now: string, name: string | undefined): TransactItem[] => {
  const base = { paymentId: payment.paymentId as string, ...refund, now };
  switch (kindOf(payment)) {
    case "sale":
      return saleRefundedItems({
        ...base,
        eventId: payment.eventId as string,
        userId: payment.userId as string,
        tierId: payment.tierId as string,
        amountCents: payment.amountCents as number,
        ...(name !== undefined && { eventTitle: name }),
      });
    case "membership":
      return membershipRefundedItems({
        ...base,
        orgId: payment.orgId as string,
        userId: payment.userId as string,
        amountCents: payment.amountCents as number,
        ...(name !== undefined && { orgName: name }),
      });
    default:
      return paymentOnlyRefundedItems(base);
  }
};

// Sends a finalize transaction, again on a TransactionConflict: another transaction touched one of its items at the same moment
// (two refunds of one org both add to its ledger TOTALS, two of one tier both count it). Any other refusal is thrown at once.
const CONFLICT_TRIES = 4;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sendFinalize = async (items: TransactItem[]): Promise<void> => {
  for (let attempt = 1; ; attempt++) {
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      return;
    } catch (err) {
      const conflict = isTransactionCanceled(err) && cancellationCodes(err).includes("TransactionConflict") && !cancellationCodes(err).includes("ConditionalCheckFailed");
      if (!conflict || attempt >= CONFLICT_TRIES) throw err;
      await sleep(20 * attempt + Math.random() * 40);
    }
  }
};

// Records the refund on our side: the payment is refunded and whatever it paid for is given back in the same transaction (the
// seat of a sale goes back on sale, a paid membership ends). If that is not in the state we expect (it should always be), the
// payment is still marked refunded on its own: the money HAS been returned, and our records must say so; the mismatch is
// logged for a person. Either way the org's ledger counts the money out (12k), in the same transaction (appended last, so the
// positions in FINALIZE_ITEM stay).
const finalize = async (payment: Item, refund: { refundId: string | null; refundStatus: string }, now: string): Promise<void> => {
  const paymentId = payment.paymentId as string;
  // A sale and a membership fee also give the student a "refund sent" note, which names the event or the org (read best effort).
  const kind = kindOf(payment);
  // The ledger line names the student and, for a ticket, the event (an orphan ticket payment too). All best effort.
  const [name, userName, eventTitle] = await Promise.all([
    kind === "sale" ? readEventTitle(payment.eventId as string) : kind === "membership" ? readOrgName(payment.orgId as string) : Promise.resolve(undefined),
    readUserName(payment.userId as string),
    kind === "orphan" && payment.purpose !== "membership" && typeof payment.eventId === "string" ? readEventTitle(payment.eventId) : Promise.resolve(undefined),
  ]);
  const title = kind === "sale" ? name : eventTitle;
  const money = moneyItems(payment, {
    flow: "out",
    now,
    ...(typeof payment.refundReason === "string" && { reason: payment.refundReason }),
    names: { ...(userName !== undefined && { userName }), ...(title !== undefined && { eventTitle: title }) },
  });
  try {
    await sendFinalize([...finalizeItems(payment, refund, now, name), ...money]);
    if (kindOf(payment) === "sale") {
      try {
        await syncSoldOut(payment.eventId as string);
      } catch (err) {
        console.error("syncSoldOut failed", err);
      }
    }
    return;
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
    const codes = cancellationCodes(err);
    if (codes[FINALIZE_ITEM.payment] === "ConditionalCheckFailed") return; // someone else recorded it already
    if (!codes.includes("ConditionalCheckFailed")) throw err; // still conflicting: the next try records it (PayMongo lists the refund)
    console.error("refund recorded without giving the purchase back: it was not in the expected state", paymentId, codes);
  }
  try {
    await sendFinalize([...paymentOnlyRefundedItems({ paymentId, ...refund, now }), ...money]);
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
  }
};

// PayMongo's payment id of the payment, or null when there is no way to get it. The paid webhook normally carried it; when it
// did not, it is read from PayMongo through the checkout session (and stored, so this happens once). An answer without a
// payment is thrown, not given up on: the queue retries, and the payment may simply not be listed yet.
const resolvePaymentId = async (payment: Item, secretKey: string, now: string, lookup: RefundCalls["lookup"]): Promise<string | null> => {
  const known = payment.paymongoPaymentId as string | undefined;
  if (known) return known;
  const sessionId = payment.checkoutSessionId as string | undefined;
  if (!sessionId) return null;
  const found = await lookup(secretKey, sessionId);
  if (!found) throw new Error("PayMongo's checkout session does not list a payment");
  await ddb.send(new UpdateCommand(paymentIdFoundUpdate({ paymentId: payment.paymentId as string, paymongoPaymentId: found, now })));
  return found;
};

// The refund for a payment, made at most once. PayMongo is first asked for the payment's refunds: one it accepted earlier (a
// try whose answer was lost, or whose recording failed) is recorded instead of making a second. A refusal of the new refund
// because one exists (isRefundRefused) asks again; if PayMongo still lists none, the refusal is thrown like any error.
const refundOnce = async (secretKey: string, paymongoPaymentId: string, payment: Item, calls: RefundCalls): Promise<ExistingRefund> => {
  const earlier = acceptedRefund(await calls.list(secretKey, paymongoPaymentId));
  if (earlier) return earlier;
  try {
    const { refundId, status } = await calls.create(secretKey, {
      paymongoPaymentId,
      amountCents: payment.amountCents as number,
      note: `${kindOf(payment) === "membership" ? "membership fee" : "ticket"} refund (${String(payment.refundReason ?? "refund")})`,
    });
    return { refundId, status };
  } catch (err) {
    if (!isRefundRefused(err)) throw err;
    const found = acceptedRefund(await calls.list(secretKey, paymongoPaymentId));
    if (!found) throw err;
    return found;
  }
};

// Refunds ONE payment in full. Safe to run again for the same payment any number of times:
//   - the payment is first CLAIMED (needs_refund -> refunding, conditional), so two workers cannot both call PayMongo
//   - a refund PayMongo already has for the payment is recorded, never made twice (refundOnce)
//   - recording the result is one conditional transaction
// A try that fails leaves its reason on the payment, which stays claimed: the sweeper queues it again after RETRY_CLAIM_MS.
// The try numbered MAX_REFUND_ATTEMPTS, or any try for a payment PayMongo does not know, marks it refund_failed instead.
// Only a failure to even record that is thrown (the queue then retries the message).
export const processRefund = async (paymentId: string, secretKey: string, now: string, calls: RefundCalls = PAYMONGO): Promise<RefundOutcome> => {
  const payment = (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(paymentId), ConsistentRead: true }))).Item;
  if (!payment || (payment.status !== "needs_refund" && payment.status !== "refunding")) return "skipped";

  try {
    const staleBefore = new Date(Date.parse(now) - STALE_CLAIM_MS).toISOString();
    await ddb.send(new UpdateCommand(claimUpdate({ paymentId, now, staleBefore })));
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    return "skipped"; // another worker is on it (if it dies, the sweeper finds the claim later), or it was settled meanwhile
  }
  const attempt = Number(payment.refundAttempts ?? 0) + 1;
  if (attempt > MAX_REFUND_ATTEMPTS) {
    // Earlier tries never finished (each timed out, so none could give up): give up now, before calling PayMongo again.
    const last = typeof payment.lastRefundError === "string" ? payment.lastRefundError : "the tries did not finish";
    await ddb.send(new UpdateCommand(refundFailedUpdate({ paymentId, reason: `gave up after ${attempt - 1} tries: ${last}`.slice(0, 300), now })));
    return "failed";
  }

  try {
    const paymongoPaymentId = await resolvePaymentId(payment, secretKey, now, calls.lookup);
    if (paymongoPaymentId === null) {
      // Neither PayMongo's payment id nor a checkout session to ask about: a person handles it in the dashboard.
      await ddb.send(new UpdateCommand(refundFailedUpdate({ paymentId, reason: "no PayMongo payment id or checkout session on record", now })));
      return "failed";
    }
    const refund = await refundOnce(secretKey, paymongoPaymentId, payment, calls);
    if (refund.status === "failed") {
      await ddb.send(new UpdateCommand(refundFailedUpdate({ paymentId, reason: "PayMongo reported the refund as failed", now, refundId: refund.refundId, refundStatus: refund.status })));
      return "failed";
    }
    await finalize(payment, { refundId: refund.refundId, refundStatus: refund.status }, now);
    return "refunded";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const unknown = isUnknownPayment(err);
    if (unknown || attempt >= MAX_REFUND_ATTEMPTS) {
      const reason = unknown ? message : `gave up after ${attempt} tries: ${message}`;
      await ddb.send(new UpdateCommand(refundFailedUpdate({ paymentId, reason: reason.slice(0, 300), now })));
      return "failed";
    }
    console.error("refund try failed, the sweeper retries it", paymentId, attempt, message);
    await ddb.send(new UpdateCommand(refundErrorNote({ paymentId, message, now }))).catch(() => undefined);
    return "retry";
  }
};

import { GetCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isConditionFailed, isTransactionCanceled, TABLE } from "./db";
import { readEventTitle } from "./event-title";
import { readOrgName } from "./org-name";
import { paymentKey } from "./keys";
import { createRefund, fetchSessionPaymentId, isAlreadyRefunded } from "./paymongo-api";
import type { TransactItem } from "./ddb-types";
import { claimUpdate, FINALIZE_ITEM, kindOf, membershipRefundedItems, paymentIdFoundUpdate, paymentOnlyRefundedItems, refundErrorNote, refundFailedUpdate, saleRefundedItems, STALE_CLAIM_MS } from "./refund-items";
import { syncSoldOut } from "./sold-out";

// What one run of the worker did with one payment.
//   refunded = PayMongo accepted the refund (or had already refunded it) and our records now say so
//   failed   = PayMongo reports the refund failed, or the payment cannot be refunded: a person must look (status refund_failed)
//   skipped  = nothing to do (already refunded, not waiting for a refund, or it vanished)
export type RefundOutcome = "refunded" | "failed" | "skipped";

type Item = Record<string, unknown>;
type CreateRefund = typeof createRefund;
type LookupPaymentId = typeof fetchSessionPaymentId;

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

// Records the refund on our side: the payment is refunded and whatever it paid for is given back in the same transaction (the
// seat of a sale goes back on sale, a paid membership ends). If that is not in the state we expect (it should always be), the
// payment is still marked refunded on its own: the money HAS been returned, and our records must say so; the mismatch is
// logged for a person.
const finalize = async (payment: Item, refund: { refundId: string | null; refundStatus: string }, now: string): Promise<void> => {
  const paymentId = payment.paymentId as string;
  // A sale and a membership fee also give the student a "refund sent" note, which names the event or the org (read best effort).
  const kind = kindOf(payment);
  const name =
    kind === "sale" ? await readEventTitle(payment.eventId as string) : kind === "membership" ? await readOrgName(payment.orgId as string) : undefined;
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: finalizeItems(payment, refund, now, name) }));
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
    console.error("refund recorded without giving the purchase back: it was not in the expected state", paymentId, codes);
  }
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: paymentOnlyRefundedItems({ paymentId, ...refund, now }) }));
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
  }
};

// PayMongo's payment id of the payment, or null when there is no way to get it. The paid webhook normally carried it; when it
// did not, it is read from PayMongo through the checkout session (and stored, so this happens once). An answer without a
// payment is thrown, not given up on: the queue retries, and the payment may simply not be listed yet.
const resolvePaymentId = async (payment: Item, secretKey: string, now: string, lookup: LookupPaymentId): Promise<string | null> => {
  const known = payment.paymongoPaymentId as string | undefined;
  if (known) return known;
  const sessionId = payment.checkoutSessionId as string | undefined;
  if (!sessionId) return null;
  const found = await lookup(secretKey, sessionId);
  if (!found) throw new Error("PayMongo's checkout session does not list a payment");
  await ddb.send(new UpdateCommand(paymentIdFoundUpdate({ paymentId: payment.paymentId as string, paymongoPaymentId: found, now })));
  return found;
};

// Refunds ONE payment in full. Safe to run again for the same payment any number of times:
//   - the payment is first CLAIMED (needs_refund -> refunding, conditional), so two workers cannot both call PayMongo
//   - a refund that PayMongo already made is recognised by its refusal of a second one (see isAlreadyRefunded)
//   - recording the result is one conditional transaction
// Anything unexpected (PayMongo down, a payment it does not know) is thrown: the queue retries and, after the last try,
// parks the message in the dead-letter queue for a person.
export const processRefund = async (
  paymentId: string,
  secretKey: string,
  now: string,
  create: CreateRefund = createRefund,
  lookup: LookupPaymentId = fetchSessionPaymentId
): Promise<RefundOutcome> => {
  const payment = (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(paymentId), ConsistentRead: true }))).Item;
  if (!payment || (payment.status !== "needs_refund" && payment.status !== "refunding")) return "skipped";

  try {
    const staleBefore = new Date(Date.parse(now) - STALE_CLAIM_MS).toISOString();
    await ddb.send(new UpdateCommand(claimUpdate({ paymentId, now, staleBefore })));
  } catch (err) {
    if (!isConditionFailed(err)) throw err;
    // Not claimable: another worker is on it (retry later through the queue) or it was settled meanwhile (nothing to do).
    const again = (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(paymentId), ConsistentRead: true }))).Item;
    if (again?.status === "refunding") throw new Error("refund already in progress, try again later");
    return "skipped";
  }

  try {
    const paymongoPaymentId = await resolvePaymentId(payment, secretKey, now, lookup);
    if (paymongoPaymentId === null) {
      // Neither PayMongo's payment id nor a checkout session to ask about: a person handles it in the dashboard.
      await ddb.send(new UpdateCommand(refundFailedUpdate({ paymentId, reason: "no PayMongo payment id or checkout session on record", now })));
      return "failed";
    }
    const { refundId, status } = await create(secretKey, {
      paymongoPaymentId,
      amountCents: payment.amountCents as number,
      note: `${kindOf(payment) === "membership" ? "membership fee" : "ticket"} refund (${String(payment.refundReason ?? "refund")})`,
    });
    if (status === "failed") {
      await ddb.send(new UpdateCommand(refundFailedUpdate({ paymentId, reason: "PayMongo reported the refund as failed", now, refundId, refundStatus: status })));
      return "failed";
    }
    await finalize(payment, { refundId, refundStatus: status }, now);
    return "refunded";
  } catch (err) {
    if (isAlreadyRefunded(err)) {
      await finalize(payment, { refundId: null, refundStatus: "already_refunded" }, now);
      return "refunded";
    }
    // Leave the reason on the payment, then let the queue retry (the claim goes stale and is taken over).
    const message = err instanceof Error ? err.message : String(err);
    await ddb.send(new UpdateCommand(refundErrorNote({ paymentId, message, now }))).catch(() => undefined);
    throw err;
  }
};

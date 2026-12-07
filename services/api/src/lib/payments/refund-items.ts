import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem, UpdateInput } from "../core/ddb-types";
import { eventMetaKey, memberKey, NEEDS_REFUND_PK, payIdGsi2, paymentKey, REFUNDING_PK, refundingGsi1, ticketKey, tierKey } from "../core/keys";
import { noteItem } from "../notifications/notification-items";
import { eventRecalledText, feeRefundSentText, refundSentText, ticketCancelledText } from "../notifications/notification-rules";
import { refundFlagParts } from "./payment-items";
import type { RefundKind } from "./payment-rules";

// ASKING FOR A REFUND
// The student cancels, or the event is recalled.

// The ticket leaves "confirmed" for "refund_pending" and its payment is flagged for a refund, in ONE transaction, so a
// paid ticket can never be refund_pending without a refund being owed (or the other way round). The tier counters stay as
// they are: until the refund is accepted it is still a paid sale.
// byStudent: a student's own request must also be inside the refund window and the ticket must not be checked in yet
// (a recall is neither: if the event is withdrawn, everyone who paid is refunded, checked in or not).
const ticketToRefundPending = (p: { eventId: string; userId: string; paymentId: string; now: string }, byStudent: boolean): UpdateInput => ({
  TableName: TABLE,
  Key: ticketKey(p.eventId, p.userId),
  UpdateExpression: "SET #status = :pending, #refundPendingAt = :now",
  ConditionExpression: `#status = :confirmed AND #price > :zero AND #paymentId = :paymentId${byStudent ? " AND #refundableUntil >= :now AND attribute_not_exists(#checkedInAt)" : ""}`,
  ExpressionAttributeNames: {
    "#status": "status",
    "#refundPendingAt": "refundPendingAt",
    "#price": "pricePaidCents",
    "#paymentId": "paymentId",
    ...(byStudent && { "#refundableUntil": "refundableUntil", "#checkedInAt": "checkedInAt" }),
  },
  ExpressionAttributeValues: { ":pending": "refund_pending", ":confirmed": "confirmed", ":zero": 0, ":now": p.now, ":paymentId": p.paymentId },
});

const paymentToNeedsRefund = (p: { paymentId: string; reason: "student_cancel" | "event_recalled"; now: string }): UpdateInput => {
  const flag = refundFlagParts({ paymentId: p.paymentId, reason: p.reason, kind: "sale", now: p.now });
  return {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: `SET ${flag.sets.join(", ")}`,
    ConditionExpression: "#status = :paid",
    ExpressionAttributeNames: flag.names,
    ExpressionAttributeValues: { ...flag.values, ":paid": "paid" },
  };
};

// Positions of the items in the student's refund request.
export const REQUEST_ITEM = { ticket: 0, payment: 1, event: 2, note: 3 } as const;

// Item 0, the ticket: a confirmed paid ticket of THIS payment becomes refund_pending, only while the refund window is open
// and the ticket is not checked in. refundableUntil was fixed at purchase from the event's refund policy, and missing means
// no refunds.
// Item 1, the payment: paid becomes needs_refund, kind sale, reason student_cancel.
// Item 2, the event: a ConditionCheck that the event is still published and has not started.
// Item 3, the note: the student's note that the ticket is cancelled and the refund is on its way.
export const studentRefundItems = (p: { eventId: string; userId: string; paymentId: string; eventTitle?: string; amountCents: number; now: string }): TransactItem[] => [
  { Update: ticketToRefundPending(p, true) },
  { Update: paymentToNeedsRefund({ paymentId: p.paymentId, reason: "student_cancel", now: p.now }) },
  {
    ConditionCheck: {
      TableName: TABLE,
      Key: eventMetaKey(p.eventId),
      ConditionExpression: "#status = :published AND #startsAt > :now",
      ExpressionAttributeNames: { "#status": "status", "#startsAt": "startsAt" },
      ExpressionAttributeValues: { ":published": "published", ":now": p.now },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: ticketCancelledText(p.eventTitle, p.amountCents), refs: { eventId: p.eventId } }),
];

// Positions of the items in a recall's refund request.
export const RECALL_REFUND_ITEM = { ticket: 0, payment: 1, note: 2 } as const;

// The same two writes for a paid ticket of a recalled event (no window and no event check: the event is recalled), and the
// student's "event recalled, refund started" note.
export const recallRefundItems = (p: { eventId: string; userId: string; paymentId: string; eventTitle?: string; amountCents: number; now: string }): TransactItem[] => [
  { Update: ticketToRefundPending(p, false) },
  { Update: paymentToNeedsRefund({ paymentId: p.paymentId, reason: "event_recalled", now: p.now }) },
  noteItem({ userId: p.userId, now: p.now, text: eventRecalledText(p.eventTitle, { outcome: "refund", amountCents: p.amountCents }), refs: { eventId: p.eventId } }),
];

// THE REFUND QUEUE

// Payments waiting for a refund (GSI1 partition PAYMENTS#needs_refund, oldest first). One small page per sweep.
export const SWEEP_PAGE = 25;
export const needsRefundQuery = (): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI1",
  KeyConditionExpression: "#pk = :pk",
  ProjectionExpression: "#paymentId, #queuedAt",
  ExpressionAttributeNames: { "#pk": "GSI1PK", "#paymentId": "paymentId", "#queuedAt": "queuedAt" },
  ExpressionAttributeValues: { ":pk": NEEDS_REFUND_PK },
  Limit: SWEEP_PAGE,
});

// The sweeper puts a payment on the queue at most once per QUEUE_RETRY_MS (this covers a message that was never sent or never
// reached the worker; an attempt that failed comes back as a stale claim, below).
export const QUEUE_RETRY_MS = 10 * 60_000;
export const queuedUpdate = (p: { paymentId: string; now: string; retryBefore: string }): UpdateInput => ({
  TableName: TABLE,
  Key: paymentKey(p.paymentId),
  UpdateExpression: "SET #queuedAt = :now",
  ConditionExpression: "#status = :needs AND (attribute_not_exists(#queuedAt) OR #queuedAt < :retryBefore)",
  ExpressionAttributeNames: { "#status": "status", "#queuedAt": "queuedAt" },
  ExpressionAttributeValues: { ":needs": "needs_refund", ":now": p.now, ":retryBefore": p.retryBefore },
});

// Stuck claims. A failed try leaves the payment refunding on the PAYMENTS#refunding list. The sweeper puts a claim older
// than RETRY_CLAIM_MS on the queue again, and the try that reaches MAX_REFUND_ATTEMPTS without success marks the refund
// failed for a person, after about 100 minutes of tries in all.
export const RETRY_CLAIM_MS = 600_000; // 10 minutes (a plain number: esbuild keeps a computed one in every bundle that imports this file)
export const MAX_REFUND_ATTEMPTS = 10;

// Claimed payments whose claim is older than `before` (oldest first). One small page per sweep.
export const staleClaimsQuery = (before: string): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI1",
  KeyConditionExpression: "#pk = :pk AND #sk < :before",
  ProjectionExpression: "#paymentId",
  ExpressionAttributeNames: { "#pk": "GSI1PK", "#sk": "GSI1SK", "#paymentId": "paymentId" },
  ExpressionAttributeValues: { ":pk": REFUNDING_PK, ":before": before },
  Limit: SWEEP_PAGE,
});

// The sweeper puts a stale claim on the queue at most once per QUEUE_RETRY_MS, and only while it is still that old claim (the
// GSI1 list may lag: the consistent condition decides).
export const requeueClaimUpdate = (p: { paymentId: string; now: string; staleBefore: string; retryBefore: string }): UpdateInput => ({
  TableName: TABLE,
  Key: paymentKey(p.paymentId),
  UpdateExpression: "SET #queuedAt = :now",
  ConditionExpression: "#status = :refunding AND #claimedAt < :staleBefore AND (attribute_not_exists(#queuedAt) OR #queuedAt < :retryBefore)",
  ExpressionAttributeNames: { "#status": "status", "#claimedAt": "refundClaimedAt", "#queuedAt": "queuedAt" },
  ExpressionAttributeValues: { ":refunding": "refunding", ":now": p.now, ":staleBefore": p.staleBefore, ":retryBefore": p.retryBefore },
});

// THE REFUND WORKER

// A worker that claimed a payment but died leaves it "refunding"; after this long another attempt may take it over. It is
// shorter than the queue's visibility timeout (90 s) and longer than the worker's own timeout (15 s), so a live worker is
// never taken over.
export const STALE_CLAIM_MS = 45_000;

// The worker takes the payment: needs_refund becomes refunding, or a refunding one whose claim went stale is taken again.
// It moves from the needs_refund list to the refunding list, by claim time, so the sweeper no longer queues it as new but
// finds it again if this try fails. refundAttempts counts the tries.
export const claimUpdate = (p: { paymentId: string; now: string; staleBefore: string }): UpdateInput => {
  const listed = refundingGsi1(p.now, p.paymentId);
  return {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: "SET #status = :refunding, #claimedAt = :now, #updatedAt = :now, #gsi1pk = :gsi1pk, #gsi1sk = :gsi1sk ADD #attempts :one",
    ConditionExpression: "#status = :needs OR (#status = :refunding AND #claimedAt < :staleBefore)",
    ExpressionAttributeNames: {
      "#status": "status",
      "#claimedAt": "refundClaimedAt",
      "#updatedAt": "updatedAt",
      "#attempts": "refundAttempts",
      "#gsi1pk": "GSI1PK",
      "#gsi1sk": "GSI1SK",
    },
    ExpressionAttributeValues: {
      ":refunding": "refunding",
      ":needs": "needs_refund",
      ":now": p.now,
      ":staleBefore": p.staleBefore,
      ":one": 1,
      ":gsi1pk": listed.GSI1PK,
      ":gsi1sk": listed.GSI1SK,
    },
  };
};

// The payment is refunded (PayMongo accepted the refund: its status is pending, processing or succeeded). It leaves the
// refunding list.
const paymentRefundedUpdate = (p: { paymentId: string; refundId: string | null; refundStatus: string; now: string }): UpdateInput => ({
  TableName: TABLE,
  Key: paymentKey(p.paymentId),
  UpdateExpression: `SET #status = :refunded, #refundedAt = :now, #updatedAt = :now, #refundStatus = :refundStatus${p.refundId ? ", #refundId = :refundId" : ""} REMOVE #gsi1pk, #gsi1sk`,
  ConditionExpression: "#status = :refunding",
  ExpressionAttributeNames: {
    "#status": "status",
    "#refundedAt": "refundedAt",
    "#updatedAt": "updatedAt",
    "#refundStatus": "refundStatus",
    "#gsi1pk": "GSI1PK",
    "#gsi1sk": "GSI1SK",
    ...(p.refundId && { "#refundId": "refundId" }),
  },
  ExpressionAttributeValues: { ":refunded": "refunded", ":refunding": "refunding", ":now": p.now, ":refundStatus": p.refundStatus, ...(p.refundId && { ":refundId": p.refundId }) },
});

export const paymentOnlyRefundedItems = (p: { paymentId: string; refundId: string | null; refundStatus: string; now: string }): TransactItem[] => [
  { Update: paymentRefundedUpdate(p) },
];

// Positions of the items in the finalize transaction of a SALE.
export const FINALIZE_ITEM = { payment: 0, ticket: 1, tier: 2, note: 3 } as const;

// PayMongo accepted the refund of a real sale. All four or none:
// Item 0, the payment: refunding becomes refunded, with PayMongo's refund id and status.
// Item 1, the ticket: refund_pending becomes refunded, only the ticket THIS payment paid for.
// Item 2, the tier: taken and sold each go down by 1, so the place goes back on sale. Guards refuse to go below zero.
// Item 3, the note: the student's refund sent note.
export const saleRefundedItems = (p: {
  paymentId: string;
  eventId: string;
  userId: string;
  tierId: string;
  eventTitle?: string;
  amountCents: number;
  refundId: string | null;
  refundStatus: string;
  now: string;
}): TransactItem[] => [
  { Update: paymentRefundedUpdate(p) },
  {
    Update: {
      TableName: TABLE,
      Key: ticketKey(p.eventId, p.userId),
      UpdateExpression: "SET #status = :refunded, #refundedAt = :now",
      ConditionExpression: "#status = :pending AND #paymentId = :paymentId",
      ExpressionAttributeNames: { "#status": "status", "#refundedAt": "refundedAt", "#paymentId": "paymentId" },
      ExpressionAttributeValues: { ":refunded": "refunded", ":pending": "refund_pending", ":now": p.now, ":paymentId": p.paymentId },
    },
  },
  {
    Update: {
      TableName: TABLE,
      Key: tierKey(p.eventId, p.tierId),
      UpdateExpression: "SET #taken = #taken - :one, #sold = #sold - :one",
      ConditionExpression: "#taken >= :one AND #sold >= :one",
      ExpressionAttributeNames: { "#taken": "taken", "#sold": "sold" },
      ExpressionAttributeValues: { ":one": 1 },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: refundSentText(p.eventTitle, p.amountCents), refs: { eventId: p.eventId } }),
];

// Positions of the items in the finalize transaction of a MEMBERSHIP fee.
export const MEMBERSHIP_FINALIZE_ITEM = { payment: 0, member: 1, note: 2 } as const;

// PayMongo accepted the refund of a membership fee. All three or none:
// Item 0, the payment: refunding becomes refunded.
// Item 1, the member: no longer has a paid term, because paidTermId is removed, so they are not active from now on while
// the term has a fee, and the fee bookkeeping is cleared. Only if this payment is still the member's last one, so an old
// refund never cuts a newer payment short. While the org charges a fee, a member without a paid term also gets no
// membership ended note later.
// Item 2, the note: the student's fee refund sent note, with the org name when it could be read.
export const membershipRefundedItems = (p: {
  paymentId: string;
  orgId: string;
  userId: string;
  amountCents: number;
  orgName?: string;
  refundId: string | null;
  refundStatus: string;
  now: string;
}): TransactItem[] => [
  { Update: paymentRefundedUpdate(p) },
  {
    Update: {
      TableName: TABLE,
      Key: memberKey(p.orgId, p.userId),
      UpdateExpression: "REMOVE #paidTerm, #last, #requested",
      ConditionExpression: "#last = :paymentId",
      ExpressionAttributeNames: { "#paidTerm": "paidTermId", "#last": "lastPaymentId", "#requested": "refundRequestedAt" },
      ExpressionAttributeValues: { ":paymentId": p.paymentId },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: feeRefundSentText(p.orgName, p.amountCents), refs: { orgId: p.orgId } }),
];

// PayMongo itself reports the refund as failed, the payment cannot be refunded at all, or the last try failed: a person has to
// look (it leaves the refunding list). When PayMongo itself answered, its refund id and status are kept with the failure.
export const refundFailedUpdate = (p: { paymentId: string; reason: string; now: string; refundId?: string; refundStatus?: string }): UpdateInput => {
  const withAnswer = p.refundId !== undefined && p.refundStatus !== undefined;
  return {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: `SET #status = :failed, #refundError = :reason, #updatedAt = :now${withAnswer ? ", #refundId = :refundId, #refundStatus = :refundStatus" : ""} REMOVE #gsi1pk, #gsi1sk`,
    ConditionExpression: "#status = :refunding",
    ExpressionAttributeNames: {
      "#status": "status",
      "#refundError": "refundError",
      "#updatedAt": "updatedAt",
      "#gsi1pk": "GSI1PK",
      "#gsi1sk": "GSI1SK",
      ...(withAnswer && { "#refundId": "refundId", "#refundStatus": "refundStatus" }),
    },
    ExpressionAttributeValues: {
      ":failed": "refund_failed",
      ":refunding": "refunding",
      ":reason": p.reason,
      ":now": p.now,
      ...(withAnswer && { ":refundId": p.refundId, ":refundStatus": p.refundStatus }),
    },
  };
};

// The worker found the payment's PayMongo id by asking PayMongo (the paid webhook had not carried it). It is stored, with
// the GSI2 lookup key, exactly as the webhook would have stored it.
export const paymentIdFoundUpdate = (p: { paymentId: string; paymongoPaymentId: string; now: string }): UpdateInput => {
  const lookup = payIdGsi2(p.paymongoPaymentId);
  return {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: "SET #pmPaymentId = :pmPaymentId, #gsi2pk = :gsi2pk, #gsi2sk = :gsi2sk, #updatedAt = :now",
    ConditionExpression: "attribute_exists(PK)",
    ExpressionAttributeNames: { "#pmPaymentId": "paymongoPaymentId", "#gsi2pk": "GSI2PK", "#gsi2sk": "GSI2SK", "#updatedAt": "updatedAt" },
    ExpressionAttributeValues: { ":pmPaymentId": p.paymongoPaymentId, ":gsi2pk": lookup.GSI2PK, ":gsi2sk": lookup.GSI2SK, ":now": p.now },
  };
};

// A failed attempt leaves its message on the payment so a person reading it sees why (the queue retries it).
export const refundErrorNote = (p: { paymentId: string; message: string; now: string }): UpdateInput => ({
  TableName: TABLE,
  Key: paymentKey(p.paymentId),
  UpdateExpression: "SET #lastError = :message, #updatedAt = :now",
  ConditionExpression: "attribute_exists(PK)",
  ExpressionAttributeNames: { "#lastError": "lastRefundError", "#updatedAt": "updatedAt" },
  ExpressionAttributeValues: { ":message": p.message.slice(0, 300), ":now": p.now },
});

// PAYMONGO'S LATER REFUND UPDATES FROM THE WEBHOOK

// A refund update names the payment by its pay_ id. Only a payment already settled is touched, because the worker's own
// call decides a payment still refunding, and its answer wins.
// failed: a refunded payment becomes refund_failed, and a person must look.
// Anything else: refundStatus is recorded on a refunded or refund_failed payment.
export const refundStatusUpdate = (p: { paymentId: string; refundStatus: string; now: string }): UpdateInput => {
  const failed = p.refundStatus === "failed";
  return {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: `SET #refundStatus = :refundStatus, #updatedAt = :now${failed ? ", #status = :failed" : ""}`,
    ConditionExpression: failed ? "#status = :refunded" : "#status = :refunded OR #status = :failed",
    ExpressionAttributeNames: { "#status": "status", "#refundStatus": "refundStatus", "#updatedAt": "updatedAt" },
    ExpressionAttributeValues: { ":refundStatus": p.refundStatus, ":now": p.now, ":refunded": "refunded", ":failed": "refund_failed" },
  };
};

// What a payment's kind is, with the old default.
export const kindOf = (payment: Record<string, unknown>): RefundKind => (payment.refundKind === "sale" || payment.refundKind === "membership" ? payment.refundKind : "orphan");

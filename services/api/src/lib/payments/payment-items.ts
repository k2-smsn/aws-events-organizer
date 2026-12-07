import type { UpdateCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem, UpdateInput } from "../core/ddb-types";
import { eventMetaKey, myPaymentGsi3, needsRefundGsi1, payIdGsi2, paymentKey, ticketKey, tierKey } from "../core/keys";
import { noteItem } from "../notifications/notification-items";
import { paymentRefundingText, ticketConfirmedText } from "../notifications/notification-rules";
import type { RefundKind, RefundReason, RequestedRefundReason } from "./payment-rules";

// The two ids PayMongo gives a payment, pay_xxx to refund it and cs_xxx for the checkout page, as extra SET clauses. Both are
// optional, because the webhook may not carry them. Shared by every update that records a webhook outcome. The pay_ id also
// becomes the payment's GSI2 key, so PayMongo's later refund updates, which name only that id, can find the payment.
const paymongoIdParts = (p: { paymongoPaymentId: string | null; checkoutSessionId: string | null }) => {
  const sets: string[] = [];
  const names: Record<string, string> = {};
  const values: Record<string, unknown> = {};
  if (p.paymongoPaymentId) {
    const lookup = payIdGsi2(p.paymongoPaymentId);
    sets.push("#pmPaymentId = :pmPaymentId", "#gsi2pk = :gsi2pk", "#gsi2sk = :gsi2sk");
    names["#pmPaymentId"] = "paymongoPaymentId";
    names["#gsi2pk"] = "GSI2PK";
    names["#gsi2sk"] = "GSI2SK";
    values[":pmPaymentId"] = p.paymongoPaymentId;
    values[":gsi2pk"] = lookup.GSI2PK;
    values[":gsi2sk"] = lookup.GSI2SK;
  }
  if (p.checkoutSessionId) {
    sets.push("#sessionId = :sessionId");
    names["#sessionId"] = "checkoutSessionId";
    values[":sessionId"] = p.checkoutSessionId;
  }
  return { sets, names, values };
};

// The money of this payment arrived: the GSI3 keys that list it in the student's payment history, see myPaymentGsi3 in
// keys.ts, as extra SET clauses. Shared by the paid update and by the flag of a payment that arrived but must be refunded at once.
const arrivedParts = (p: { paymentId: string; userId: string; now: string }) => {
  const history = myPaymentGsi3(p.userId, p.now, p.paymentId);
  return {
    sets: ["#gsi3pk = :gsi3pk", "#gsi3sk = :gsi3sk"],
    names: { "#gsi3pk": "GSI3PK", "#gsi3sk": "GSI3SK" } as Record<string, string>,
    values: { ":gsi3pk": history.GSI3PK, ":gsi3sk": history.GSI3SK } as Record<string, unknown>,
  };
};

// STARTING A PAYMENT

// Positions of the two items in the start transaction.
export const START_ITEM = { payment: 0, ticket: 1 } as const;

export type StartParams = {
  paymentId: string;
  eventId: string;
  orgId: string;
  userId: string;
  tierId: string;
  amountCents: number;
  holdExpiresAt: string;
  now: string;
};

// The payment is created and linked to the held ticket in ONE transaction, so a double click can never make two payments.
// Item 0, the payment: a new item with status pending. Its id is the reference_number PayMongo will send back.
// Item 1, the ticket: its paymentId becomes this payment, only while it is STILL the same live hold and has no payment yet.
// status is a DynamoDB reserved word, so every attribute name is an alias, and tests/lib/expressions.test.ts checks this.
export const startPaymentItems = (p: StartParams): TransactItem[] => [
  {
    Put: {
      TableName: TABLE,
      Item: {
        ...paymentKey(p.paymentId),
        paymentId: p.paymentId,
        eventId: p.eventId,
        orgId: p.orgId,
        userId: p.userId,
        tierId: p.tierId,
        amountCents: p.amountCents,
        currency: "PHP",
        holdExpiresAt: p.holdExpiresAt,
        status: "pending",
        createdAt: p.now,
        updatedAt: p.now,
      },
      ConditionExpression: "attribute_not_exists(PK)",
    },
  },
  {
    Update: {
      TableName: TABLE,
      Key: ticketKey(p.eventId, p.userId),
      UpdateExpression: "SET #paymentId = :paymentId",
      ConditionExpression: "#status = :held AND #holdExpiresAt = :seen AND attribute_not_exists(#paymentId)",
      ExpressionAttributeNames: { "#paymentId": "paymentId", "#status": "status", "#holdExpiresAt": "holdExpiresAt" },
      ExpressionAttributeValues: { ":paymentId": p.paymentId, ":held": "held", ":seen": p.holdExpiresAt },
    },
  },
];

// Remembers the checkout page PayMongo made (only while the payment is still pending).
export const sessionSavedUpdate = (p: { paymentId: string; sessionId: string; checkoutUrl: string; now: string }): UpdateCommandInput => ({
  TableName: TABLE,
  Key: paymentKey(p.paymentId),
  UpdateExpression: "SET #sessionId = :sessionId, #checkoutUrl = :checkoutUrl, #updatedAt = :now",
  ConditionExpression: "#status = :pending",
  ExpressionAttributeNames: { "#sessionId": "checkoutSessionId", "#checkoutUrl": "checkoutUrl", "#updatedAt": "updatedAt", "#status": "status" },
  ExpressionAttributeValues: { ":sessionId": p.sessionId, ":checkoutUrl": p.checkoutUrl, ":now": p.now, ":pending": "pending" },
});

// CONFIRMING A PAYMENT FROM THE VERIFIED PAID WEBHOOK

// Positions of the items in the confirm transaction (note never explains a failure: its id is new).
export const CONFIRM_ITEM = { payment: 0, ticket: 1, tier: 2, event: 3, note: 4 } as const;

export type ConfirmParams = {
  paymentId: string;
  eventId: string;
  userId: string;
  tierId: string;
  paymongoPaymentId: string | null;
  checkoutSessionId: string | null;
  // Read best-effort by the webhook; a note without it is still correct.
  eventTitle?: string;
  now: string;
};

// A pending payment becomes paid. A second delivery of the same webhook fails the condition, which is how duplicates are
// spotted. Shared by every kind of payment: it records PayMongo's ids and, with the pay_ id, the GSI2 lookup key, and lists
// the payment in the student's history on GSI3. A membership fee also gets the end of its refund window, refundableUntil.
export const paymentPaidUpdate = (p: {
  paymentId: string;
  userId: string;
  paymongoPaymentId: string | null;
  checkoutSessionId: string | null;
  refundableUntil?: string;
  now: string;
}): UpdateInput => {
  const ids = paymongoIdParts(p);
  const arrived = arrivedParts(p);
  const until = p.refundableUntil !== undefined;
  return {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: `SET ${["#status = :paid", "#paidAt = :now", "#updatedAt = :now", ...ids.sets, ...arrived.sets, ...(until ? ["#until = :until"] : [])].join(", ")}`,
    ConditionExpression: "#status = :pending",
    ExpressionAttributeNames: { "#status": "status", "#paidAt": "paidAt", "#updatedAt": "updatedAt", ...ids.names, ...arrived.names, ...(until && { "#until": "refundableUntil" }) },
    ExpressionAttributeValues: { ":paid": "paid", ":pending": "pending", ":now": p.now, ...ids.values, ...arrived.values, ...(until && { ":until": p.refundableUntil }) },
  };
};

// The held ticket becomes a confirmed ticket, the place becomes a sale, the payment becomes paid, and the student gets a
// note. All five or none:
// Item 0, the payment: pending becomes paid. A second delivery of the same webhook fails here, which is how duplicates are spotted.
// Item 1, the ticket: held becomes confirmed, only if it is still the hold THIS payment was started for. The hold's ttl and
// GSI3 keys go, so the TTL backstop and the lazy release can no longer touch it. Not time checked on purpose: a hold that
// ran out but has not been released yet still owns its place, so the student who paid keeps it.
// Item 2, the tier: sold grows by 1, guarded by sold staying below taken, because the place is already counted in taken since
// the hold. A place that is not held is never sold.
// Item 3, the event: a ConditionCheck that the event is still published. A recalled event refunds instead, and nothing is written.
// Item 4, the note: the student's ticket confirmed note. A second delivery never gets here, because item 0 stops it.
export const confirmItems = (p: ConfirmParams): TransactItem[] => [
  { Update: paymentPaidUpdate(p) },
  {
    Update: {
      TableName: TABLE,
      Key: ticketKey(p.eventId, p.userId),
      // "ttl" is reserved, so it is aliased here too.
      UpdateExpression: "SET #status = :confirmed, #confirmedAt = :now REMOVE #ttl, #gsi3pk, #gsi3sk",
      ConditionExpression: "#status = :held AND #paymentId = :paymentId",
      ExpressionAttributeNames: {
        "#status": "status",
        "#confirmedAt": "confirmedAt",
        "#ttl": "ttl",
        "#gsi3pk": "GSI3PK",
        "#gsi3sk": "GSI3SK",
        "#paymentId": "paymentId",
      },
      ExpressionAttributeValues: { ":confirmed": "confirmed", ":held": "held", ":now": p.now, ":paymentId": p.paymentId },
    },
  },
  {
    Update: {
      TableName: TABLE,
      Key: tierKey(p.eventId, p.tierId),
      UpdateExpression: "SET #sold = #sold + :one",
      ConditionExpression: "#sold < #taken",
      ExpressionAttributeNames: { "#sold": "sold", "#taken": "taken" },
      ExpressionAttributeValues: { ":one": 1 },
    },
  },
  {
    ConditionCheck: {
      TableName: TABLE,
      Key: eventMetaKey(p.eventId),
      ConditionExpression: "#status = :published",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":published": "published" },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: ticketConfirmedText(p.eventTitle), refs: { eventId: p.eventId } }),
];

export type ConfirmFailure = "duplicate" | "conflict" | Exclude<RefundReason, "amount_mismatch">;

// Why a cancelled confirm transaction failed, from its codes per item. In order of priority: the payment was already handled,
// and then nothing else matters, the hold is gone, the event is not published, the counters are wrong.
// conflict means no condition was false. Another transaction was touching the same item, so just try again.
export const confirmFailure = (codes: readonly (string | undefined)[]): ConfirmFailure => {
  const failed = (i: number) => codes[i] === "ConditionalCheckFailed";
  if (failed(CONFIRM_ITEM.payment)) return "duplicate";
  if (failed(CONFIRM_ITEM.ticket)) return "no_hold";
  if (failed(CONFIRM_ITEM.event)) return "event_not_published";
  if (failed(CONFIRM_ITEM.tier)) return "counters";
  return "conflict";
};

// FLAGGING A PAYMENT FOR A REFUND

// What flagging does to a payment, whatever the reason: status needs_refund, why, the kind (see RefundKind), and the sparse
// GSI1 keys that list it for the refund sweeper. The caller adds the condition on the status it is moving away from.
export const refundFlagParts = (p: { paymentId: string; reason: RefundReason | RequestedRefundReason; kind: RefundKind; now: string }) => {
  const gsi = needsRefundGsi1(p.now, p.paymentId);
  return {
    sets: ["#status = :needs", "#reason = :reason", "#kind = :kind", "#updatedAt = :now", "#gsi1pk = :gsi1pk", "#gsi1sk = :gsi1sk"],
    names: {
      "#status": "status",
      "#reason": "refundReason",
      "#kind": "refundKind",
      "#updatedAt": "updatedAt",
      "#gsi1pk": "GSI1PK",
      "#gsi1sk": "GSI1SK",
    } as Record<string, string>,
    values: { ":needs": "needs_refund", ":reason": p.reason, ":kind": p.kind, ":now": p.now, ":gsi1pk": gsi.GSI1PK, ":gsi1sk": gsi.GSI1SK } as Record<string, unknown>,
  };
};

// A VERIFIED PAYMENT THAT CANNOT BE TURNED INTO A TICKET

// The payment is real money that arrived but cannot buy a ticket: the hold was released or expired before the payment
// arrived, or the event was recalled. It is flagged for the refund: status needs_refund, with the sparse GSI1 keys that list
// such payments oldest first. Only a payment still pending can be flagged. The money did arrive, so the payment is also
// listed in the student's history on GSI3, where it shows as being refunded.
export const needsRefundUpdate = (p: {
  paymentId: string;
  userId: string;
  reason: RefundReason;
  paymongoPaymentId: string | null;
  checkoutSessionId: string | null;
  now: string;
}): UpdateInput => {
  const flag = refundFlagParts({ paymentId: p.paymentId, reason: p.reason, kind: "orphan", now: p.now });
  const ids = paymongoIdParts(p);
  const arrived = arrivedParts(p);
  return {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: `SET ${[...flag.sets, ...ids.sets, ...arrived.sets].join(", ")}`,
    ConditionExpression: "#status = :pending",
    ExpressionAttributeNames: { ...flag.names, ...ids.names, ...arrived.names },
    ExpressionAttributeValues: { ...flag.values, ":pending": "pending", ...ids.values, ...arrived.values },
  };
};

// The same flagging for the payment of a TICKET, plus the student's note saying the payment is being refunded and why. Both
// or none. A membership payment is flagged with needsRefundUpdate alone.
// Item 0, the payment: pending becomes needs_refund.
// Item 1, the note: the payment is being refunded.
export const NEEDS_REFUND_ITEM = { payment: 0, note: 1 } as const;
export const needsRefundItems = (p: {
  paymentId: string;
  reason: RefundReason;
  paymongoPaymentId: string | null;
  checkoutSessionId: string | null;
  userId: string;
  eventId: string;
  eventTitle?: string;
  now: string;
}): TransactItem[] => [
  { Update: needsRefundUpdate(p) },
  noteItem({ userId: p.userId, now: p.now, text: paymentRefundingText(p.eventTitle, p.reason), refs: { eventId: p.eventId } }),
];

// A SECOND PayMongo payment arrived for a payment already settled with a different pay_ id. This should never happen,
// because one checkout page takes one payment. It is recorded so the refund can return it. ADD on a set is idempotent.
export const extraPaymentUpdate = (p: { paymentId: string; paymongoPaymentId: string; now: string }): UpdateCommandInput => ({
  TableName: TABLE,
  Key: paymentKey(p.paymentId),
  UpdateExpression: "ADD #extra :extra SET #updatedAt = :now",
  ExpressionAttributeNames: { "#extra": "duplicatePaymentIds", "#updatedAt": "updatedAt" },
  ExpressionAttributeValues: { ":extra": new Set([p.paymongoPaymentId]), ":now": p.now },
});

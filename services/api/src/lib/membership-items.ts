import { TABLE } from "./db";
import type { TransactItem, UpdateInput } from "./ddb-types";
import { memberKey, memberTermGsi3, orgMetaKey, paymentKey } from "./keys";
import { staleBefore } from "./membership-fee";
import { noteItem } from "./notification-items";
import { membershipDecidedText } from "./notification-rules";
import { paymentPaidUpdate, refundFlagParts } from "./payment-items";
import type { RefundReason } from "./payment-rules";

// DynamoDB expressions for deciding a membership application and for paying (and refunding) a membership fee. Every attribute
// name is an alias because "status" and others are reserved words (tests/membership-items.test.ts checks this).

// ---- Deciding an application ----

export const DECIDE_ITEM = { member: 0, note: 1 } as const;

// An officer approves or rejects a pending application. The decision and the student's note are ONE transaction, so a decision
// always comes with its note.
//   0 member: only a pending application can be decided (it also fails when the member does not exist). Approving into an org
//             with a fee sets expiresAt = the approval time (already past: the member is "awaiting payment").
//   1 note:   "application approved / not approved" for the student, with the org name when it could be read
export const decideMembershipItems = (p: {
  orgId: string;
  userId: string;
  status: "approved" | "rejected";
  by: string;
  now: string;
  expiresAt?: string;
  orgName?: string;
}): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: memberKey(p.orgId, p.userId),
      // "status" is a reserved word, so it is aliased as #s.
      UpdateExpression: `SET #s = :new, decidedAt = :now, decidedBy = :by${p.expiresAt ? ", expiresAt = :expires" : ""}`,
      ConditionExpression: "#s = :pending",
      ExpressionAttributeNames: { "#s": "status" },
      ExpressionAttributeValues: {
        ":new": p.status,
        ":pending": "pending",
        ":now": p.now,
        ":by": p.by,
        ...(p.expiresAt && { ":expires": p.expiresAt }),
      },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: membershipDecidedText(p.orgName, p.status, p.expiresAt !== undefined), refs: { orgId: p.orgId } }),
];

// ---- Starting a payment ----

export const START_MEMBERSHIP_ITEM = { payment: 0, member: 1 } as const;

// The payment is created and linked to the member in ONE transaction, so a double click can never make two payments.
//   0 payment: new item (purpose membership, status pending). Its id is the reference_number PayMongo sends back.
//   1 member:  pendingPaymentId = this payment, only for an approved member who is still payable (expiresAt before the term end)
//              and has no fresh unpaid payment (an old one, more than an hour, is replaced)
export const startMembershipPaymentItems = (p: { paymentId: string; orgId: string; userId: string; amountCents: number; termEndsAt: string; now: string }): TransactItem[] => [
  {
    Put: {
      TableName: TABLE,
      Item: {
        ...paymentKey(p.paymentId),
        paymentId: p.paymentId,
        purpose: "membership",
        orgId: p.orgId,
        userId: p.userId,
        amountCents: p.amountCents,
        currency: "PHP",
        termEndsAt: p.termEndsAt,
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
      Key: memberKey(p.orgId, p.userId),
      UpdateExpression: "SET #pending = :paymentId, #pendingAt = :now",
      ConditionExpression: "#status = :approved AND #expiresAt < :termEndsAt AND (attribute_not_exists(#pending) OR #pendingAt < :staleBefore)",
      ExpressionAttributeNames: { "#pending": "pendingPaymentId", "#pendingAt": "pendingPaymentAt", "#status": "status", "#expiresAt": "expiresAt" },
      ExpressionAttributeValues: { ":paymentId": p.paymentId, ":now": p.now, ":approved": "approved", ":termEndsAt": p.termEndsAt, ":staleBefore": staleBefore(p.now) },
    },
  },
];

// ---- Confirming a payment (the verified "paid" webhook) ----

export const MEMBERSHIP_CONFIRM_ITEM = { payment: 0, member: 1, org: 2 } as const;

// The member is paid up until the end of the term, the payment becomes paid. All three or none:
//   0 payment: pending -> paid (duplicates fail here)
//   1 member:  still approved and still THIS payment's membership: expiresAt = the term end that was charged, lastPaymentId
//              remembered (it is what an officer can refund), the pending link removed, and the paid term listed on GSI3
//              (memberTermGsi3) so the expiry sweeper finds it when it ends
//   2 org:     ConditionCheck that the org is still active (an inactive org refunds instead)
export const membershipConfirmItems = (p: {
  paymentId: string;
  orgId: string;
  userId: string;
  termEndsAt: string;
  paymongoPaymentId: string | null;
  checkoutSessionId: string | null;
  now: string;
}): TransactItem[] => [
  { Update: paymentPaidUpdate(p) },
  {
    Update: {
      TableName: TABLE,
      Key: memberKey(p.orgId, p.userId),
      UpdateExpression: "SET #expiresAt = :termEndsAt, #last = :paymentId, #paidAt = :now, #g3pk = :terms, #g3sk = :termEndsAt REMOVE #pending, #pendingAt",
      ConditionExpression: "#status = :approved AND #pending = :paymentId",
      ExpressionAttributeNames: {
        "#expiresAt": "expiresAt",
        "#last": "lastPaymentId",
        "#paidAt": "feePaidAt",
        "#pending": "pendingPaymentId",
        "#pendingAt": "pendingPaymentAt",
        "#status": "status",
        "#g3pk": "GSI3PK",
        "#g3sk": "GSI3SK",
      },
      ExpressionAttributeValues: { ":termEndsAt": p.termEndsAt, ":paymentId": p.paymentId, ":now": p.now, ":approved": "approved", ":terms": memberTermGsi3(p.termEndsAt).GSI3PK },
    },
  },
  {
    ConditionCheck: {
      TableName: TABLE,
      Key: orgMetaKey(p.orgId),
      ConditionExpression: "#status = :active",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":active": "active" },
    },
  },
];

export type MembershipConfirmFailure = "duplicate" | "conflict" | Extract<RefundReason, "no_membership">;

// Why a cancelled membership confirm failed: the payment was already handled (duplicate), the membership is no longer what
// this payment was for (no_membership: not approved any more, a newer payment replaced it, or the org is inactive), or nothing
// was false and another writer was in the way (conflict: try again).
export const membershipConfirmFailure = (codes: readonly (string | undefined)[]): MembershipConfirmFailure => {
  const failed = (i: number) => codes[i] === "ConditionalCheckFailed";
  if (failed(MEMBERSHIP_CONFIRM_ITEM.payment)) return "duplicate";
  if (failed(MEMBERSHIP_CONFIRM_ITEM.member) || failed(MEMBERSHIP_CONFIRM_ITEM.org)) return "no_membership";
  return "conflict";
};

// ---- An officer refunds the fee ----

export const MEMBERSHIP_REFUND_ITEM = { payment: 0, member: 1 } as const;

// The fee payment is flagged for a full refund and the member notes that a refund was asked for (so it cannot be asked twice).
// The membership stays active until PayMongo accepts the refund (refund-items.ts finishes it).
//   0 payment: paid -> needs_refund (kind membership)
//   1 member:  only the member's LAST fee payment, and only once
export const membershipRefundItems = (p: { orgId: string; userId: string; paymentId: string; now: string }): TransactItem[] => {
  const flag = refundFlagParts({ paymentId: p.paymentId, reason: "membership_refund", kind: "membership", now: p.now });
  const payment: UpdateInput = {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: `SET ${flag.sets.join(", ")}`,
    ConditionExpression: "#status = :paid",
    ExpressionAttributeNames: flag.names,
    ExpressionAttributeValues: { ...flag.values, ":paid": "paid" },
  };
  return [
    { Update: payment },
    {
      Update: {
        TableName: TABLE,
        Key: memberKey(p.orgId, p.userId),
        UpdateExpression: "SET #requested = :now",
        ConditionExpression: "#last = :paymentId AND attribute_not_exists(#requested)",
        ExpressionAttributeNames: { "#requested": "refundRequestedAt", "#last": "lastPaymentId" },
        ExpressionAttributeValues: { ":now": p.now, ":paymentId": p.paymentId },
      },
    },
  ];
};

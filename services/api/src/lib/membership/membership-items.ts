import type { PutCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem, UpdateInput } from "../core/ddb-types";
import { feeRefundableUntil } from "./fee-refund";
import { memberGsi1, memberKey, orgMetaKey, paymentKey } from "../core/keys";
import { staleBefore } from "./membership-fee";
import { noteItem } from "../notifications/notification-items";
import { membershipDecidedText, membershipRemovedText } from "../notifications/notification-rules";
import { paymentPaidUpdate, refundFlagParts } from "../payments/payment-items";
import type { RefundReason } from "../payments/payment-rules";

// DynamoDB expressions for deciding a membership application and for paying (and refunding) a membership fee. Every attribute
// name is an alias because "status" and others are reserved words (tests/membership-items.test.ts checks this).

// ---- Deciding an application ----

export const DECIDE_ITEM = { member: 0, note: 1 } as const;

// An officer approves or rejects a pending application. The decision and the student's note are ONE transaction, so a decision
// always comes with its note.
//   0 member: only a pending application can be decided (it also fails when the member does not exist). An approval joins the
//             running term (termId, when there is one: lib/membership.ts termToJoin). A member approved into an org with a fee
//             has not paid for it yet, so they are "awaiting payment".
//   1 note:   "application approved / not approved" for the student, with the org name when it could be read; feeDue adds
//             "pay the membership fee"
export const decideMembershipItems = (p: {
  orgId: string;
  userId: string;
  status: "approved" | "rejected";
  by: string;
  now: string;
  termId?: string;
  feeDue?: boolean;
  orgName?: string;
}): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: memberKey(p.orgId, p.userId),
      // "status" is a reserved word, so it is aliased as #s.
      UpdateExpression: `SET #s = :new, decidedAt = :now, decidedBy = :by${p.termId ? ", #joined = :termId" : ""}`,
      ConditionExpression: "#s = :pending",
      ExpressionAttributeNames: { "#s": "status", ...(p.termId && { "#joined": "joinedTermId" }) },
      ExpressionAttributeValues: {
        ":new": p.status,
        ":pending": "pending",
        ":now": p.now,
        ":by": p.by,
        ...(p.termId && { ":termId": p.termId }),
      },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: membershipDecidedText(p.orgName, p.status, p.feeDue === true), refs: { orgId: p.orgId } }),
];

// ---- Applying (again) ----

// The statuses that may apply again: a rejected application, a removed member (12c).
export const REAPPLY_STATUSES: readonly string[] = ["rejected", "removed"];

// A student's application: a fresh pending item. `previous` is the item it replaces (read consistently by apply-to-org), absent
// for a first application. Only the fee link is kept (lastPaymentId and refundRequestedAt), so an officer can still refund the
// last fee paid (refund-items.ts finds the member by lastPaymentId); term fields, decision and role start afresh. The Put
// writes only if the old item is still what was read: none at all, or the same status and the same fee link (a refund that
// finished or was asked for in between is a 409, never undone).
//   Example: Ana was removed (lastPaymentId p1) and applies again -> { status: "pending", lastPaymentId: "p1", ... }
export const applyPut = (p: { orgId: string; userId: string; name: unknown; email: unknown; now: string; previous?: Record<string, unknown> }): PutCommandInput => {
  const prev = p.previous;
  const last = typeof prev?.lastPaymentId === "string" ? prev.lastPaymentId : undefined;
  const requested = typeof prev?.refundRequestedAt === "string" ? prev.refundRequestedAt : undefined;
  const item = {
    ...memberKey(p.orgId, p.userId),
    ...memberGsi1(p.userId, p.orgId), // puts the membership in "a student's orgs"
    orgId: p.orgId,
    userId: p.userId,
    name: p.name,
    email: p.email,
    status: "pending",
    appliedAt: p.now,
    ...(last && { lastPaymentId: last }),
    ...(requested && { refundRequestedAt: requested }),
  };
  if (!prev) return { TableName: TABLE, Item: item, ConditionExpression: "attribute_not_exists(PK)" };
  return {
    TableName: TABLE,
    Item: item,
    ConditionExpression: [
      "#s = :old",
      last ? "#last = :last" : "attribute_not_exists(#last)",
      requested ? "#requested = :requested" : "attribute_not_exists(#requested)",
    ].join(" AND "),
    ExpressionAttributeNames: { "#s": "status", "#last": "lastPaymentId", "#requested": "refundRequestedAt" },
    ExpressionAttributeValues: { ":old": prev.status, ...(last && { ":last": last }), ...(requested && { ":requested": requested }) },
  };
};

// ---- Removing a member (12c) ----

export const REMOVE_ITEM = { member: 0, note: 1, payment: 2 } as const;

// An officer removes an approved member. The item stays as the record (status removed, when, by whom); the role goes, so a later
// re-approval never brings back officer powers. The member and the student's note are written together (the handler adds the
// activity log entry after them). Removed inside the 28-day window of their fee (lib/fee-refund.ts removalRefundsFee), the
// member also gets the fee back (12e): `refund` names that fee.
//   0 member:  still approved and still holding the role that was read (none = still none); with a refund also: this fee is
//              still their last one and no refund was asked for yet, and the request is noted (refundRequestedAt)
//   1 note:    "You were removed from X." with the org name when it could be read (and the refund with its amount)
//   2 payment: (with a refund only) paid and inside its window -> needs_refund (kind membership, reason member_removed)
export const removeMemberItems = (p: {
  orgId: string;
  userId: string;
  roleId: string | null;
  by: string;
  now: string;
  orgName?: string;
  refund?: { paymentId: string; amountCents: number };
}): TransactItem[] => {
  const refund = p.refund;
  const conditions = ["#s = :approved", p.roleId ? "#role = :role" : "attribute_not_exists(#role)", ...(refund ? ["#last = :paymentId", "attribute_not_exists(#requested)"] : [])];
  return [
    {
      Update: {
        TableName: TABLE,
        Key: memberKey(p.orgId, p.userId),
        UpdateExpression: `SET #s = :removed, #at = :now, #by = :by${refund ? ", #requested = :now" : ""} REMOVE #role`,
        ConditionExpression: conditions.join(" AND "),
        ExpressionAttributeNames: {
          "#s": "status",
          "#at": "removedAt",
          "#by": "removedBy",
          "#role": "roleId",
          ...(refund && { "#last": "lastPaymentId", "#requested": "refundRequestedAt" }),
        },
        ExpressionAttributeValues: {
          ":removed": "removed",
          ":approved": "approved",
          ":now": p.now,
          ":by": p.by,
          ...(p.roleId && { ":role": p.roleId }),
          ...(refund && { ":paymentId": refund.paymentId }),
        },
      },
    },
    noteItem({ userId: p.userId, now: p.now, text: membershipRemovedText(p.orgName, refund?.amountCents), refs: { orgId: p.orgId } }),
    ...(refund ? [{ Update: feePaymentFlag({ paymentId: refund.paymentId, reason: "member_removed", now: p.now }) }] : []),
  ];
};

// ---- Starting a payment ----

export const START_MEMBERSHIP_ITEM = { payment: 0, member: 1 } as const;

// The payment is created and linked to the member in ONE transaction, so a double click can never make two payments.
//   0 payment: new item (purpose membership, status pending). Its id is the reference_number PayMongo sends back.
//   1 member:  pendingPaymentId = this payment, only for an approved member who has not paid for this term yet and has no
//              fresh unpaid payment (an old one, more than an hour, is replaced)
export const startMembershipPaymentItems = (p: {
  paymentId: string;
  orgId: string;
  userId: string;
  amountCents: number;
  termId: string;
  termEndsAt: string;
  now: string;
}): TransactItem[] => [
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
        termId: p.termId,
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
      ConditionExpression: "#status = :approved AND (attribute_not_exists(#paidTerm) OR #paidTerm <> :termId) AND (attribute_not_exists(#pending) OR #pendingAt < :staleBefore)",
      ExpressionAttributeNames: { "#pending": "pendingPaymentId", "#pendingAt": "pendingPaymentAt", "#status": "status", "#paidTerm": "paidTermId" },
      ExpressionAttributeValues: { ":paymentId": p.paymentId, ":now": p.now, ":approved": "approved", ":termId": p.termId, ":staleBefore": staleBefore(p.now) },
    },
  },
];

// ---- Confirming a payment (the verified "paid" webhook) ----

export const MEMBERSHIP_CONFIRM_ITEM = { payment: 0, member: 1, org: 2 } as const;

// The member has paid for the term, the payment becomes paid. All three or none:
//   0 payment: pending -> paid (duplicates fail here), with the end of its refund window (lib/fee-refund.ts: 28 days, at most
//              until the term ends)
//   1 member:  still approved and still THIS payment's membership: paying joins the term that was charged and pays for it
//              (joinedTermId and paidTermId), lastPaymentId remembered (it is what an officer can refund), the pending link removed
//   2 org:     ConditionCheck that the org is still active AND still runs that term (a payment that arrives after a new term
//              was opened, or for an inactive org, is refunded instead)
export const membershipConfirmItems = (p: {
  paymentId: string;
  orgId: string;
  userId: string;
  termId: string;
  termEndsAt: string;
  paymongoPaymentId: string | null;
  checkoutSessionId: string | null;
  now: string;
}): TransactItem[] => [
  { Update: paymentPaidUpdate({ ...p, refundableUntil: feeRefundableUntil(p.now, p.termEndsAt) }) },
  {
    Update: {
      TableName: TABLE,
      Key: memberKey(p.orgId, p.userId),
      UpdateExpression: "SET #joined = :termId, #paidTerm = :termId, #last = :paymentId, #paidAt = :now REMOVE #pending, #pendingAt",
      ConditionExpression: "#status = :approved AND #pending = :paymentId",
      ExpressionAttributeNames: {
        "#joined": "joinedTermId",
        "#paidTerm": "paidTermId",
        "#last": "lastPaymentId",
        "#paidAt": "feePaidAt",
        "#pending": "pendingPaymentId",
        "#pendingAt": "pendingPaymentAt",
        "#status": "status",
      },
      ExpressionAttributeValues: { ":termId": p.termId, ":paymentId": p.paymentId, ":now": p.now, ":approved": "approved" },
    },
  },
  {
    ConditionCheck: {
      TableName: TABLE,
      Key: orgMetaKey(p.orgId),
      ConditionExpression: "#status = :active AND #term = :termId",
      ExpressionAttributeNames: { "#status": "status", "#term": "termId" },
      ExpressionAttributeValues: { ":active": "active", ":termId": p.termId },
    },
  },
];

export type MembershipConfirmFailure = "duplicate" | "conflict" | Extract<RefundReason, "no_membership">;

// Why a cancelled membership confirm failed: the payment was already handled (duplicate), the membership is no longer what
// this payment was for (no_membership: not approved any more, a newer payment replaced it, the org is inactive or runs another term now), or nothing
// was false and another writer was in the way (conflict: try again).
export const membershipConfirmFailure = (codes: readonly (string | undefined)[]): MembershipConfirmFailure => {
  const failed = (i: number) => codes[i] === "ConditionalCheckFailed";
  if (failed(MEMBERSHIP_CONFIRM_ITEM.payment)) return "duplicate";
  if (failed(MEMBERSHIP_CONFIRM_ITEM.member) || failed(MEMBERSHIP_CONFIRM_ITEM.org)) return "no_membership";
  return "conflict";
};

// ---- Renewing in a free term ----

export const RENEW_ITEM = { member: 0, org: 1 } as const;

// A member of a free org joins its new term (lib/membership.ts renewRefusal says when that is allowed). Both or none:
//   0 member: joinedTermId = the term, only for an approved member who has not joined it yet
//   1 org:    ConditionCheck: still active, still THIS term, still free, and the term has not ended
export const renewItems = (p: { orgId: string; userId: string; termId: string; now: string }): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: memberKey(p.orgId, p.userId),
      UpdateExpression: "SET #joined = :termId, #renewedAt = :now",
      ConditionExpression: "#status = :approved AND (attribute_not_exists(#joined) OR #joined <> :termId)",
      ExpressionAttributeNames: { "#joined": "joinedTermId", "#renewedAt": "renewedAt", "#status": "status" },
      ExpressionAttributeValues: { ":termId": p.termId, ":now": p.now, ":approved": "approved" },
    },
  },
  {
    ConditionCheck: {
      TableName: TABLE,
      Key: orgMetaKey(p.orgId),
      ConditionExpression: "#status = :active AND #term = :termId AND #ends > :now AND (attribute_not_exists(#fee) OR #fee = :zero)",
      ExpressionAttributeNames: { "#status": "status", "#term": "termId", "#ends": "membershipExpiresAt", "#fee": "membershipFeeCents" },
      ExpressionAttributeValues: { ":active": "active", ":termId": p.termId, ":now": p.now, ":zero": 0 },
    },
  },
];

// ---- Refunding the fee (12e) ----

// A paid fee inside its refund window is flagged for a full refund (kind membership). Shared by the student's own refund and by
// a removal inside the window. The window is checked here, in the write, not only by the handler's read.
export const feePaymentFlag = (p: { paymentId: string; reason: "membership_refund" | "member_removed"; now: string }): UpdateInput => {
  const flag = refundFlagParts({ paymentId: p.paymentId, reason: p.reason, kind: "membership", now: p.now });
  return {
    TableName: TABLE,
    Key: paymentKey(p.paymentId),
    UpdateExpression: `SET ${flag.sets.join(", ")}`,
    ConditionExpression: "#status = :paid AND #until >= :now",
    ExpressionAttributeNames: { ...flag.names, "#until": "refundableUntil" },
    ExpressionAttributeValues: { ...flag.values, ":paid": "paid" },
  };
};

export const SELF_REFUND_ITEM = { payment: 0, member: 1 } as const;

// The student takes their fee back inside its window (lib/fee-refund.ts). Both or none:
//   0 payment: paid and inside its window -> needs_refund (reason membership_refund)
//   1 member:  still approved, this fee is still their LAST one, and no refund was asked for yet. The request is noted
//              (refundRequestedAt), which ends the paid membership at once (lib/membership.ts feePaid); PayMongo's acceptance
//              finishes it later (refund-items.ts).
export const selfRefundItems = (p: { orgId: string; userId: string; paymentId: string; now: string }): TransactItem[] => [
  { Update: feePaymentFlag({ paymentId: p.paymentId, reason: "membership_refund", now: p.now }) },
  {
    Update: {
      TableName: TABLE,
      Key: memberKey(p.orgId, p.userId),
      UpdateExpression: "SET #requested = :now",
      ConditionExpression: "#s = :approved AND #last = :paymentId AND attribute_not_exists(#requested)",
      ExpressionAttributeNames: { "#s": "status", "#requested": "refundRequestedAt", "#last": "lastPaymentId" },
      ExpressionAttributeValues: { ":approved": "approved", ":now": p.now, ":paymentId": p.paymentId },
    },
  },
];

import type { DeleteCommandInput, PutCommandInput, QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { logItem, type LogActor } from "../orgs/activity-log";
import { TABLE } from "../core/db";
import type { TransactItem } from "../core/ddb-types";
import { removalRefundsFee } from "../membership/fee-refund";
import { memberKey, ticketKey, userPk, userProfileKey } from "../core/keys";
import { PERSONAS } from "./demo-personas";
import { formatPhp } from "../notifications/notification-rules";
import { DIRECTOR_ROLE_ID } from "../orgs/permissions";
import { planCancel } from "../tickets/ticket-cancel";

// Deleting an account: the rules and item builders of DELETE /me and the admin's DELETE /users/{email}, one path for both.
// Refused while money can still move, which means a refund on its way, money the user could still get back or a recall still
// running, and refused for a Director, an admin account and the five shared demo accounts.
// Otherwise the profile becomes a TOMBSTONE first, and lib/account/account-guard.ts stops new claims and applications at once.
// Then holds are released, upcoming free tickets cancelled, every other ticket deleted, every membership deleted with a
// member.account_deleted log entry in its org, the rest of the user's partition deleted, and the Cognito user last.
// Payments and log entries are KEPT. They keep the user id, which now reads Deleted user.
// Example: Ana has a free ticket to Chess Night, a paid no refund ticket to Gala Night, and is an approved member of Chess
// Club. Deleting her account gives the Chess Night place back, deletes the Gala ticket, whose place stays sold because she
// paid under a no refund policy, deletes her membership with one log entry in Chess Club, and deletes her notes and her
// Cognito user.

type Item = Record<string, unknown>;

// The name a tombstone profile carries, so anything that shows the user's name still reads well.
export const DELETED_NAME = "Deleted user";

// The admin's route names the user by email (the same email Set Director takes). Returns the lowercase email, or null.
export const parseEmailParam = (raw: string | undefined): string | null => {
  if (!raw) return null;
  let text = raw;
  try {
    text = decodeURIComponent(raw);
  } catch {
    return null;
  }
  const email = text.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
};

// The five public demo accounts, see lib/account/demo-personas.ts, are never deleted, because the demo reset guard would
// notice one missing and reset the whole demo for every visitor. The reason joins the others, so a visitor still sees the
// account's real reasons.
// Example: a visitor signed in as Dan presses Delete account and is refused with this line and any other reason Dan has.
export const DEMO_ACCOUNT_REASON = "This is a shared demo account, so it cannot be deleted.";

export const isDemoAccount = (email: unknown): boolean =>
  typeof email === "string" && PERSONAS.some((p) => p.email === email.trim().toLowerCase());

// WHAT HAPPENS TO EACH TICKET

// release: an unpaid hold is deleted and its place given back, see lib/tickets/hold-release.ts. Money that arrives later is
// refunded by the webhook, as for any hold that ended.
// cancel: a confirmed FREE ticket of an upcoming event is cancelled and its place goes back on sale, see
// lib/tickets/ticket-cancel.ts.
// delete: anything else that holds no money that can move, a past, used, cancelled or refunded ticket, or a paid one with no
// refund left, whose place stays sold.
// refuse: money can still move. Gives the reason for the answer.
export type TicketStep = { action: "release" } | { action: "cancel" } | { action: "delete" } | { action: "refuse"; reason: string };

export const ticketStep = (ticket: Item, event: Item | undefined, now: string): TicketStep => {
  const title = typeof event?.title === "string" ? event.title : "an event";
  if (ticket.status === "refund_pending") return { action: "refuse", reason: `The refund for the ticket to ${title} is still on its way. Try again once it has arrived.` };
  // A recalled event's tickets are refunded or cancelled by process-recall within seconds; a confirmed one is still waiting.
  if (ticket.status === "confirmed" && event?.status === "recalled") {
    return { action: "refuse", reason: `${title} was recalled and its tickets are still being refunded. Try again in a minute.` };
  }
  const plan = planCancel(ticket, event, now);
  if (plan.action === "release" || plan.action === "cancel") return { action: plan.action };
  if (plan.action === "refund") {
    return { action: "refuse", reason: `The ticket to ${title} can still be cancelled for a refund of ${formatPhp(ticket.pricePaidCents as number)}. Cancel it first, or wait until its refund window ends.` };
  }
  return { action: "delete" };
};

// MEMBERSHIPS AND PAYMENTS

// Whether this membership stops the deletion: null for no, otherwise the reason, worded once the org's name is known, because
// the handler reads the name only for a refusal. feePayment is the member's last fee payment, lastPaymentId, if any.
export const membershipRefusal = (member: Item, feePayment: Item | undefined, now: string): ((orgName: string) => string) | null => {
  if (member.status !== "approved") return null;
  if (member.roleId === DIRECTOR_ROLE_ID) return (orgName) => `The account is the Director of ${orgName}. The admin must set another Director first.`;
  if (removalRefundsFee(member, feePayment, now)) {
    const amount = formatPhp(feePayment!.amountCents as number);
    return (orgName) => `The membership fee of ${amount} for ${orgName} can still be refunded. Refund it first, or wait until its refund window ends.`;
  }
  return null;
};

// A payment whose money arrived (the MYPAY# list) and is not settled: a refund is waiting, being made, or failed and waits for
// a person (the student sees all three as "on its way").
export const paymentRefusal = (payment: Item): string | null =>
  payment.status === "paid" || payment.status === "refunded" ? null : `A refund of ${formatPhp(payment.amountCents as number)} is still on its way. Try again once it has arrived.`;

// WRITES

// The tombstone REPLACES the profile (name and email go). Written once: a retry keeps the first deletedAt.
export const tombstonePut = (p: { userId: string; by: string; now: string }): PutCommandInput => ({
  TableName: TABLE,
  Item: { ...userProfileKey(p.userId), userId: p.userId, name: DELETED_NAME, deletedAt: p.now, deletedBy: p.by },
  ConditionExpression: "attribute_not_exists(#deletedAt)",
  ExpressionAttributeNames: { "#deletedAt": "deletedAt" },
});

// A ticket that is deleted outright, only if it is still in the state that was judged.
export const ticketDelete = (p: { eventId: string; userId: string; status: string }): DeleteCommandInput => ({
  TableName: TABLE,
  Key: ticketKey(p.eventId, p.userId),
  ConditionExpression: "#status = :seen",
  ExpressionAttributeNames: { "#status": "status" },
  ExpressionAttributeValues: { ":seen": p.status },
});

// One membership: deleted only if it is still as judged (same status, not the Director, the same fee refund state), together
// with the org's log entry (the second item), so officers see why the member left their lists.
export const memberDeleteItems = (p: { member: Item; actor: LogActor; now: string }): TransactItem[] => {
  const m = p.member;
  const orgId = m.orgId as string;
  const userId = m.userId as string;
  const requested = typeof m.refundRequestedAt === "string" ? m.refundRequestedAt : undefined;
  const roleId = typeof m.roleId === "string" ? m.roleId : undefined;
  return [
    {
      Delete: {
        TableName: TABLE,
        Key: memberKey(orgId, userId),
        ConditionExpression: [
          "#status = :status",
          "(attribute_not_exists(#roleId) OR #roleId <> :director)",
          requested ? "#requested = :requested" : "attribute_not_exists(#requested)",
        ].join(" AND "),
        ExpressionAttributeNames: { "#status": "status", "#roleId": "roleId", "#requested": "refundRequestedAt" },
        ExpressionAttributeValues: { ":status": m.status, ":director": DIRECTOR_ROLE_ID, ...(requested && { ":requested": requested }) },
      },
    },
    logItem({
      orgId,
      action: "member.account_deleted",
      actor: p.actor,
      now: p.now,
      target: { userId, ...(typeof m.name === "string" && { name: m.name }) },
      details: { memberStatus: m.status as string, ...(roleId && { roleId }) },
    }),
  ];
};

// READS

// Everything GSI1 lists for the user: memberships (SK MEMBER#orgId) and tickets (SK TICKET#userId). Eventually consistent:
// the handler re-reads each item from the table before deciding.
export const userIndexQuery = (userId: string): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI1",
  KeyConditionExpression: "#pk = :pk",
  ExpressionAttributeNames: { "#pk": "GSI1PK" },
  ExpressionAttributeValues: { ":pk": userPk(userId) },
});

// The keys of everything in the user's own partition (profile, notes, payment-limit counters).
export const userPartitionQuery = (userId: string): QueryCommandInput => ({
  TableName: TABLE,
  KeyConditionExpression: "#pk = :pk",
  ProjectionExpression: "#pk, #sk",
  ExpressionAttributeNames: { "#pk": "PK", "#sk": "SK" },
  ExpressionAttributeValues: { ":pk": userPk(userId) },
  ConsistentRead: true,
});

import type { QueryCommandInput, TransactWriteCommandInput, UpdateCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import { eventPk, recallJobKey, RECALL_PREFIX, ticketKey, TICKET_PREFIX, tierKey } from "../core/keys";
import { noteItem } from "../notifications/notification-items";
import { eventRecalledText } from "../notifications/notification-rules";

type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];
type Item = Record<string, unknown>;

// WHICH STREAM RECORD STARTS THE PROCESSING

// The part of a DynamoDB stream record that is read. Keys are always present, whatever the stream view type.
export type RecallRecord = {
  eventName?: string;
  dynamodb?: { SequenceNumber?: string; Keys?: Record<string, { S?: string } | undefined> };
};

// The insertion of a recall job item (RECALL#<eventId> / JOB) means "process this event's tickets".
// The event source mapping already filters for it; the handler checks again.
export const parseRecallJob = (record: RecallRecord): { eventId: string } | null => {
  if (record.eventName !== "INSERT") return null;
  const keys = record.dynamodb?.Keys;
  const pk = keys?.PK?.S;
  if (!pk || !pk.startsWith(RECALL_PREFIX) || keys?.SK?.S !== "JOB") return null;
  const eventId = pk.slice(RECALL_PREFIX.length);
  return eventId ? { eventId } : null;
};

// WHAT HAPPENS TO EACH TICKET OF A RECALLED EVENT

// release: an unpaid HOLD is deleted and its place given back.
// cancel: a confirmed FREE ticket is marked cancelled and its place given back.
// refund: a confirmed PAID ticket is marked refund_pending and its payment flagged for a refund, see recallRefundItems.
// skip: already cancelled, refunded or in a refund, so nothing to do.
export type RecallAction = "release" | "cancel" | "refund" | "skip";

export const planRecallTicket = (ticket: Item): RecallAction => {
  if (ticket.status === "held") return "release";
  if (ticket.status === "confirmed") return (ticket.pricePaidCents as number) > 0 ? "refund" : "cancel";
  return "skip";
};

// What a run did, stored on the job item.
export type RecallCounts = { released: number; cancelled: number; refundPending: number; skipped: number; failed: number };
export const emptyCounts = (): RecallCounts => ({ released: 0, cancelled: 0, refundPending: 0, skipped: 0, failed: 0 });

// DYNAMODB EXPRESSIONS
// Every attribute name is aliased, because status and ttl are reserved words.

// All the tickets of one event, read consistently, only the fields the processor needs.
export const ticketsQuery = (eventId: string): QueryCommandInput => ({
  TableName: TABLE,
  KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :prefix)",
  ProjectionExpression: "#userId, #tierId, #status, #price, #holdExpiresAt, #paymentId",
  ExpressionAttributeNames: {
    "#pk": "PK",
    "#sk": "SK",
    "#userId": "userId",
    "#tierId": "tierId",
    "#status": "status",
    "#price": "pricePaidCents",
    "#holdExpiresAt": "holdExpiresAt",
    "#paymentId": "paymentId",
  },
  ExpressionAttributeValues: { ":pk": eventPk(eventId), ":prefix": TICKET_PREFIX },
  ConsistentRead: true,
});

// Positions of the items in the cancel transaction.
export const RECALL_CANCEL_ITEM = { ticket: 0, tier: 1, note: 2 } as const;

// A recalled event's confirmed FREE ticket is cancelled. Like a student's own cancellation, see ticket-cancel.ts, but with no
// check that the event is still published, because the event is recalled, which is the whole point.
// Item 0, the ticket: confirmed AND free becomes cancelled, with the reason recalled.
// Item 1, the tier: taken and sold each go down by 1, never below zero, so the counts match the real tickets for reports.
// Item 2, the note: the student's note that the event was recalled and the ticket cancelled.
export const recallCancelItems = (p: { eventId: string; userId: string; tierId: string; eventTitle?: string; now: string }): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: ticketKey(p.eventId, p.userId),
      UpdateExpression: "SET #status = :cancelled, #cancelledAt = :now, #cancelReason = :reason",
      ConditionExpression: "#status = :confirmed AND #price = :zero",
      ExpressionAttributeNames: { "#status": "status", "#cancelledAt": "cancelledAt", "#cancelReason": "cancelReason", "#price": "pricePaidCents" },
      ExpressionAttributeValues: { ":cancelled": "cancelled", ":confirmed": "confirmed", ":zero": 0, ":now": p.now, ":reason": "recalled" },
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
  noteItem({ userId: p.userId, now: p.now, text: eventRecalledText(p.eventTitle, { outcome: "cancelled" }), refs: { eventId: p.eventId } }),
];

// A confirmed PAID ticket WITHOUT an online payment on record (it predates payments): refund_pending only, there is nothing
// to refund through PayMongo. The tier counters stay as they are: it is still a paid sale. A ticket that has a payment goes
// through recallRefundItems (lib/refund-items.ts) instead, which also flags the payment.
export const refundPendingUpdate = (p: { eventId: string; userId: string; now: string }): UpdateCommandInput => ({
  TableName: TABLE,
  Key: ticketKey(p.eventId, p.userId),
  UpdateExpression: "SET #status = :pending, #refundPendingAt = :now",
  ConditionExpression: "#status = :confirmed AND #price > :zero",
  ExpressionAttributeNames: { "#status": "status", "#refundPendingAt": "refundPendingAt", "#price": "pricePaidCents" },
  ExpressionAttributeValues: { ":pending": "refund_pending", ":confirmed": "confirmed", ":zero": 0, ":now": p.now },
});

// Marks the job item finished and stores what the run did. It only EDITS an existing job item (the condition): an UpdateItem
// on a missing item would CREATE it, and a created item is an INSERT in the table stream, which is exactly what starts this
// processor, so it would start itself a second time.
export const jobDoneUpdate = (p: { eventId: string; counts: RecallCounts; now: string }): UpdateCommandInput => ({
  TableName: TABLE,
  Key: recallJobKey(p.eventId),
  UpdateExpression: "SET #status = :status, #processedAt = :now, #counts = :counts",
  ConditionExpression: "attribute_exists(PK)",
  ExpressionAttributeNames: { "#status": "status", "#processedAt": "processedAt", "#counts": "counts" },
  ExpressionAttributeValues: {
    ":status": p.counts.failed === 0 ? "done" : "done_with_errors",
    ":now": p.now,
    ":counts": p.counts,
  },
});
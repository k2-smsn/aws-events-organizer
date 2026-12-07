import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem } from "../core/ddb-types";
import { eventGsi2, eventPk, ticketKey, TICKET_PREFIX } from "../core/keys";
import { noteItem } from "./notification-items";
import { eventReminderText } from "./notification-rules";

// The hourly sweeper's DynamoDB expressions. Every attribute name is an alias because "status" and others are reserved words
// (tests/expressions.test.ts checks this).

// A reminder goes out to a confirmed ticket when its event starts within this many hours.
export const REMINDER_WINDOW_HOURS = 24;

// The published events that start from now until REMINDER_WINDOW_HOURS later. GSI2 (EVENTS / startsAt) holds the published
// events in time order and projects every attribute, so the title and start time come with it. The status filter is a safety
// net (the index entry is removed when an event is unpublished). A GSI read is eventually consistent: an event published a
// moment ago may be missed by this hour's sweep and found by the next one.
export const upcomingEventsQuery = (now: string, startKey?: Record<string, unknown>): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI2",
  KeyConditionExpression: "#g2pk = :events AND #g2sk BETWEEN :from AND :to",
  FilterExpression: "#status = :published",
  ExpressionAttributeNames: { "#g2pk": "GSI2PK", "#g2sk": "GSI2SK", "#status": "status" },
  ExpressionAttributeValues: {
    ":events": eventGsi2(now).GSI2PK,
    ":from": now,
    ":to": new Date(Date.parse(now) + REMINDER_WINDOW_HOURS * 60 * 60 * 1000).toISOString(),
    ":published": "published",
  },
  ...(startKey && { ExclusiveStartKey: startKey }),
});

// The confirmed tickets of one event that have not been reminded and have not been used. They sit in the event's own partition
// (EVENT#id / TICKET#userId). A consistent read; the filter runs after the read, so a page can hold fewer than `limit` tickets.
export const ticketsToRemindQuery = (eventId: string, limit: number, startKey?: Record<string, unknown>): QueryCommandInput => ({
  TableName: TABLE,
  KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :prefix)",
  FilterExpression: "#status = :confirmed AND attribute_not_exists(#reminderSentAt) AND attribute_not_exists(#checkedInAt)",
  ExpressionAttributeNames: { "#pk": "PK", "#sk": "SK", "#status": "status", "#reminderSentAt": "reminderSentAt", "#checkedInAt": "checkedInAt" },
  ExpressionAttributeValues: { ":pk": eventPk(eventId), ":prefix": TICKET_PREFIX, ":confirmed": "confirmed" },
  ConsistentRead: true,
  Limit: limit,
  ...(startKey && { ExclusiveStartKey: startKey }),
});

// Positions of the items in the reminder transaction.
export const REMINDER_ITEM = { ticket: 0, note: 1 } as const;

// One reminder, once: the ticket is marked AND the student gets the note, or neither. The condition re-checks everything the
// query filtered on, so a ticket that was cancelled, used or already reminded in the meantime (or by an overlapping run) is
// refused and no second note is written.
//   0 ticket: reminderSentAt = now
//   1 note:   "Reminder: X starts Sat 1 Jun, 8:00 AM (Philippine time)."
export const reminderItems = (p: { eventId: string; userId: string; eventTitle?: string; startsAt: string; now: string }): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: ticketKey(p.eventId, p.userId),
      UpdateExpression: "SET #reminderSentAt = :now",
      ConditionExpression: "#status = :confirmed AND attribute_not_exists(#reminderSentAt) AND attribute_not_exists(#checkedInAt)",
      ExpressionAttributeNames: { "#status": "status", "#reminderSentAt": "reminderSentAt", "#checkedInAt": "checkedInAt" },
      ExpressionAttributeValues: { ":now": p.now, ":confirmed": "confirmed" },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: eventReminderText(p.eventTitle, p.startsAt), refs: { eventId: p.eventId } }),
];

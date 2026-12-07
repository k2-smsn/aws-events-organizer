import { randomUUID } from "node:crypto";
import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem, UpdateInput } from "../core/ddb-types";
import { NOTIFICATION_PREFIX, notificationKey, userPk } from "../core/keys";
import { notificationTtl, type NotificationText } from "./notification-rules";

// A new note id: the creation time (ISO UTC, fixed width) and 8 random hex characters. The time comes first, so a backwards
// query on the student's partition returns the newest note first; the random part tells two notes of the same millisecond apart.
export const newNotificationId = (now: string): string => `${now}-${randomUUID().replaceAll("-", "").slice(0, 8)}`;

type NotificationRefs = { eventId?: string; orgId?: string };

// notificationPut with a fresh id: what every writer except the tests uses.
export const noteItem = (p: { userId: string; now: string; text: NotificationText; refs?: NotificationRefs }): TransactItem =>
  notificationPut({ ...p, id: newNotificationId(p.now) });

// The note as one item of a transaction: it is written together with the change it announces (all or none), so a change can
// never happen without its note. The condition only guards against writing over an existing item; a repeated delivery is
// already stopped by the other items of the transaction. Never put undefined in an item: the optional refs are added only
// when present.
export const notificationPut = (p: { userId: string; id: string; now: string; text: NotificationText; refs?: NotificationRefs }): TransactItem => ({
  Put: {
    TableName: TABLE,
    Item: {
      ...notificationKey(p.userId, p.id),
      id: p.id,
      kind: p.text.kind,
      title: p.text.title,
      body: p.text.body,
      ...(p.refs?.eventId !== undefined && { eventId: p.refs.eventId }),
      ...(p.refs?.orgId !== undefined && { orgId: p.refs.orgId }),
      createdAt: p.now,
      ttl: notificationTtl(p.now),
    },
    ConditionExpression: "attribute_not_exists(PK)",
  },
});

// The caller's notes, newest first. A consistent read: the list must show a note the moment its change succeeded.
export const notificationsQuery = (p: { userId: string; limit: number; startKey?: Record<string, string> }): QueryCommandInput => ({
  TableName: TABLE,
  KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :prefix)",
  ExpressionAttributeNames: { "#pk": "PK", "#sk": "SK" },
  ExpressionAttributeValues: { ":pk": userPk(p.userId), ":prefix": NOTIFICATION_PREFIX },
  ScanIndexForward: false,
  ConsistentRead: true,
  Limit: p.limit,
  ...(p.startKey && { ExclusiveStartKey: p.startKey }),
});

// Marks one note read. if_not_exists keeps the FIRST read time, so reading twice changes nothing. The condition only checks
// that the note exists (it may have expired): the key is built from the caller's own id, so nobody can mark another's note.
export const markReadUpdate = (p: { userId: string; id: string; now: string }): UpdateInput => ({
  TableName: TABLE,
  Key: notificationKey(p.userId, p.id),
  UpdateExpression: "SET #readAt = if_not_exists(#readAt, :now)",
  ConditionExpression: "attribute_exists(PK)",
  ExpressionAttributeNames: { "#readAt": "readAt" },
  ExpressionAttributeValues: { ":now": p.now },
});

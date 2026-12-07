import { describe, expect, it } from "vitest";
import { NOTIFICATION_PREFIX, notificationKey } from "../../../src/lib/core/keys";
import { markReadUpdate, newNotificationId, noteItem, notificationPut, notificationsQuery } from "../../../src/lib/notifications/notification-items";
import { isNotificationId, ticketConfirmedText } from "../../../src/lib/notifications/notification-rules";

const NOW = "2030-01-01T00:00:00.123Z";
const ID = `${NOW}-0a1b2c3d`;

describe("notification keys", () => {
  it("a note lives in the student's own partition under NOTIF#<id>", () => {
    expect(NOTIFICATION_PREFIX).toBe("NOTIF#");
    expect(notificationKey("u1", ID)).toEqual({ PK: "USER#u1", SK: `NOTIF#${ID}` });
  });
});

describe("newNotificationId", () => {
  it("starts with the time and is valid, and two ids of the same moment differ", () => {
    const a = newNotificationId(NOW);
    expect(a.startsWith(`${NOW}-`)).toBe(true);
    expect(isNotificationId(a)).toBe(true);
    expect(newNotificationId(NOW)).not.toBe(a);
  });
  it("sorts in time order as text", () => {
    expect(newNotificationId("2030-01-01T00:00:00.000Z") < newNotificationId("2030-01-01T00:00:00.001Z")).toBe(true);
    expect(newNotificationId("2030-01-01T23:59:59.999Z") < newNotificationId("2030-01-02T00:00:00.000Z")).toBe(true);
  });
});

describe("notificationPut", () => {
  const put = notificationPut({ userId: "u1", id: ID, now: NOW, text: ticketConfirmedText("Intramurals Night"), refs: { eventId: "e1" } }).Put!;

  it("writes the whole note, with a numeric ttl 90 days ahead, and never overwrites", () => {
    expect(put.Item).toEqual({
      PK: "USER#u1",
      SK: `NOTIF#${ID}`,
      id: ID,
      kind: "ticket_confirmed",
      title: "Ticket confirmed",
      body: "Your ticket for Intramurals Night is confirmed.",
      eventId: "e1",
      createdAt: NOW,
      ttl: Math.floor(Date.parse(NOW) / 1000) + 90 * 86400,
    });
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK)");
  });
  it("has no attribute called status (the stream readers look at it) and no GSI keys", () => {
    expect(put.Item).not.toHaveProperty("status");
    for (const k of ["GSI1PK", "GSI1SK", "GSI2PK", "GSI2SK", "GSI3PK", "GSI3SK"]) expect(put.Item).not.toHaveProperty(k);
  });
  it("leaves out refs it does not have, and never holds undefined", () => {
    const bare = notificationPut({ userId: "u1", id: ID, now: NOW, text: ticketConfirmedText() }).Put!.Item!;
    expect(bare).not.toHaveProperty("eventId");
    expect(bare).not.toHaveProperty("orgId");
    expect(Object.values(bare).includes(undefined)).toBe(false);
    const both = notificationPut({ userId: "u1", id: ID, now: NOW, text: ticketConfirmedText(), refs: { eventId: "e1", orgId: "o1" } }).Put!.Item!;
    expect(both).toMatchObject({ eventId: "e1", orgId: "o1" });
  });
});

describe("noteItem", () => {
  it("is notificationPut with a fresh id made from the time", () => {
    const a = noteItem({ userId: "u1", now: NOW, text: ticketConfirmedText("Gala"), refs: { eventId: "e1" } }).Put!;
    const b = noteItem({ userId: "u1", now: NOW, text: ticketConfirmedText("Gala"), refs: { eventId: "e1" } }).Put!;
    expect(a.Item!.SK).toMatch(/^NOTIF#2030-01-01T00:00:00\.123Z-[0-9a-f]{8}$/);
    expect(a.Item!.id).toBe((a.Item!.SK as string).slice("NOTIF#".length));
    expect(a.Item!.SK).not.toBe(b.Item!.SK);
    expect(a.Item).toMatchObject({ PK: "USER#u1", kind: "ticket_confirmed", eventId: "e1", createdAt: NOW });
    expect(a.ConditionExpression).toBe("attribute_not_exists(PK)");
  });
});

describe("notificationsQuery", () => {
  it("reads the student's notes newest first, consistently, and only notes", () => {
    const q = notificationsQuery({ userId: "u1", limit: 20 });
    expect(q.KeyConditionExpression).toBe("#pk = :pk AND begins_with(#sk, :prefix)");
    expect(q.ExpressionAttributeValues).toEqual({ ":pk": "USER#u1", ":prefix": "NOTIF#" });
    expect(q.ScanIndexForward).toBe(false);
    expect(q.ConsistentRead).toBe(true);
    expect(q.Limit).toBe(20);
    expect(q).not.toHaveProperty("IndexName");
    expect(q).not.toHaveProperty("ExclusiveStartKey");
  });
  it("continues from a cursor", () => {
    const key = { PK: "USER#u1", SK: `NOTIF#${ID}` };
    expect(notificationsQuery({ userId: "u1", limit: 5, startKey: key }).ExclusiveStartKey).toEqual(key);
  });
});

describe("markReadUpdate", () => {
  const u = markReadUpdate({ userId: "u1", id: ID, now: NOW });
  it("sets readAt once: the first read time is kept, a missing note is refused", () => {
    expect(u.Key).toEqual({ PK: "USER#u1", SK: `NOTIF#${ID}` });
    expect(u.UpdateExpression).toBe("SET #readAt = if_not_exists(#readAt, :now)");
    expect(u.ConditionExpression).toBe("attribute_exists(PK)");
    expect(u.ExpressionAttributeNames).toEqual({ "#readAt": "readAt" });
    expect(u.ExpressionAttributeValues).toEqual({ ":now": NOW });
  });
});

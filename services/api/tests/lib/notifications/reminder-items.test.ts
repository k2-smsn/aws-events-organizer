import { describe, expect, it } from "vitest";
import { REMINDER_ITEM, REMINDER_WINDOW_HOURS, reminderItems, ticketsToRemindQuery, upcomingEventsQuery } from "../../../src/lib/notifications/reminder-items";

const NOW = "2030-05-31T09:00:00.000Z";

describe("upcomingEventsQuery", () => {
  const q = upcomingEventsQuery(NOW);

  it("reads GSI2 (the published events by start time) from now to 24 hours ahead", () => {
    expect(REMINDER_WINDOW_HOURS).toBe(24);
    expect(q.IndexName).toBe("GSI2");
    expect(q.KeyConditionExpression).toBe("#g2pk = :events AND #g2sk BETWEEN :from AND :to");
    expect(q.ExpressionAttributeValues).toEqual({ ":events": "EVENTS", ":from": NOW, ":to": "2030-06-01T09:00:00.000Z", ":published": "published" });
    expect(q.FilterExpression).toBe("#status = :published");
    expect(q.ExpressionAttributeNames).toEqual({ "#g2pk": "GSI2PK", "#g2sk": "GSI2SK", "#status": "status" });
  });
  it("continues from a key", () => {
    expect(q).not.toHaveProperty("ExclusiveStartKey");
    const key = { PK: "EVENT#e1", SK: "META", GSI2PK: "EVENTS", GSI2SK: "2030-06-01T00:00:00Z" };
    expect(upcomingEventsQuery(NOW, key).ExclusiveStartKey).toEqual(key);
  });
});

describe("ticketsToRemindQuery", () => {
  const q = ticketsToRemindQuery("e1", 100);

  it("reads one event's tickets from its own partition, consistently", () => {
    expect(q).not.toHaveProperty("IndexName");
    expect(q.KeyConditionExpression).toBe("#pk = :pk AND begins_with(#sk, :prefix)");
    expect(q.ExpressionAttributeValues).toEqual({ ":pk": "EVENT#e1", ":prefix": "TICKET#", ":confirmed": "confirmed" });
    expect(q.ConsistentRead).toBe(true);
    expect(q.Limit).toBe(100);
  });
  it("keeps confirmed tickets that were not reminded and not used", () => {
    expect(q.FilterExpression).toBe("#status = :confirmed AND attribute_not_exists(#reminderSentAt) AND attribute_not_exists(#checkedInAt)");
    expect(q.ExpressionAttributeNames).toEqual({ "#pk": "PK", "#sk": "SK", "#status": "status", "#reminderSentAt": "reminderSentAt", "#checkedInAt": "checkedInAt" });
  });
  it("continues from a key", () => {
    const key = { PK: "EVENT#e1", SK: "TICKET#u1" };
    expect(ticketsToRemindQuery("e1", 5, key).ExclusiveStartKey).toEqual(key);
  });
});

describe("reminderItems", () => {
  const items = reminderItems({ eventId: "e1", userId: "u1", eventTitle: "Gala", startsAt: "2030-06-01T00:00:00Z", now: NOW });

  it("two items in the order REMINDER_ITEM names", () => {
    expect(items).toHaveLength(2);
    expect(items[REMINDER_ITEM.ticket]!.Update).toBeDefined();
    expect(items[REMINDER_ITEM.note]!.Put).toBeDefined();
  });
  it("ticket: marked reminded only if still confirmed, not reminded and not used", () => {
    const u = items[REMINDER_ITEM.ticket]!.Update!;
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(u.UpdateExpression).toBe("SET #reminderSentAt = :now");
    expect(u.ConditionExpression).toBe("#status = :confirmed AND attribute_not_exists(#reminderSentAt) AND attribute_not_exists(#checkedInAt)");
    expect(u.ExpressionAttributeNames).toEqual({ "#status": "status", "#reminderSentAt": "reminderSentAt", "#checkedInAt": "checkedInAt" });
    expect(u.ExpressionAttributeValues).toEqual({ ":now": NOW, ":confirmed": "confirmed" });
  });
  it("note: the student's own reminder, with the start in Philippine time", () => {
    const put = items[REMINDER_ITEM.note]!.Put!;
    expect(put.Item).toMatchObject({
      PK: "USER#u1",
      kind: "event_reminder",
      body: "Reminder: Gala starts Sat 1 Jun, 8:00 AM (Philippine time).",
      eventId: "e1",
      createdAt: NOW,
    });
    expect(put.Item).not.toHaveProperty("status");
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK)");
  });
  it("an event without a title still gives a reminder, and nothing is undefined", () => {
    const bare = reminderItems({ eventId: "e1", userId: "u1", startsAt: "2030-06-01T00:00:00Z", now: NOW });
    expect(bare[REMINDER_ITEM.note]!.Put!.Item!.body).toBe("Reminder: your event starts Sat 1 Jun, 8:00 AM (Philippine time).");
    expect(Object.values(bare[REMINDER_ITEM.note]!.Put!.Item!).includes(undefined)).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { isNotificationId, notificationTtl, NOTIFICATION_TTL_DAYS, parseMarkReadBody, ticketConfirmedText, toNotificationRow } from "../src/lib/notification-rules";

const ID = "2030-01-01T00:00:00.000Z-0a1b2c3d";

describe("ticketConfirmedText", () => {
  it("names the event when it knows the title", () => {
    expect(ticketConfirmedText("Intramurals Night")).toEqual({ kind: "ticket_confirmed", title: "Ticket confirmed", body: "Your ticket for Intramurals Night is confirmed." });
  });
  it("is still correct without a title", () => {
    expect(ticketConfirmedText().body).toBe("Your ticket is confirmed.");
    expect(ticketConfirmedText("").body).toBe("Your ticket is confirmed.");
  });
});

describe("notificationTtl", () => {
  it("is Unix seconds, 90 days after the note is written", () => {
    expect(NOTIFICATION_TTL_DAYS).toBe(90);
    expect(notificationTtl("1970-01-01T00:00:00.000Z")).toBe(90 * 86400);
    expect(notificationTtl("2030-01-01T00:00:00.999Z")).toBe(Date.parse("2030-01-01T00:00:00.000Z") / 1000 + 90 * 86400);
  });
});

describe("isNotificationId", () => {
  it("accepts only <ISO time>-<8 hex>", () => {
    expect(isNotificationId(ID)).toBe(true);
    for (const bad of ["", "abc", "2030-01-01T00:00:00.000Z", "2030-01-01T00:00:00.000Z-0A1B2C3D", "2030-01-01T00:00:00.000Z-0a1b2c3", `${ID}x`, `x${ID}`, 5, null, undefined]) {
      expect(isNotificationId(bad), String(bad)).toBe(false);
    }
  });
});

describe("parseMarkReadBody", () => {
  it("accepts exactly one of { id } or { all: true }", () => {
    expect(parseMarkReadBody(JSON.stringify({ id: ID }))).toEqual({ ok: true, target: { id: ID } });
    expect(parseMarkReadBody('{"all":true}')).toEqual({ ok: true, target: { all: true } });
  });
  it("rejects bad bodies with a clear message", () => {
    const both = 'Send either {"id": "..."} or {"all": true}';
    expect(parseMarkReadBody(undefined)).toEqual({ ok: false, error: "Body must be valid JSON" });
    expect(parseMarkReadBody("{bad")).toEqual({ ok: false, error: "Body must be valid JSON" });
    expect(parseMarkReadBody("[1]")).toEqual({ ok: false, error: "Body must be a JSON object" });
    expect(parseMarkReadBody("null")).toEqual({ ok: false, error: "Body must be a JSON object" });
    expect(parseMarkReadBody("{}")).toEqual({ ok: false, error: both });
    expect(parseMarkReadBody(JSON.stringify({ id: ID, all: true }))).toEqual({ ok: false, error: both });
    expect(parseMarkReadBody('{"id":"nope"}')).toEqual({ ok: false, error: "id: invalid" });
    expect(parseMarkReadBody('{"id":5}')).toEqual({ ok: false, error: "id: invalid" });
    expect(parseMarkReadBody('{"all":false}')).toEqual({ ok: false, error: "all: must be true" });
    expect(parseMarkReadBody('{"all":"true"}')).toEqual({ ok: false, error: "all: must be true" });
    expect(parseMarkReadBody('{"all":true,"x":1}')).toEqual({ ok: false, error: 'Unrecognized key: "x"' });
  });
});

describe("toNotificationRow", () => {
  const item = { PK: "USER#u1", SK: `NOTIF#${ID}`, id: ID, kind: "ticket_confirmed", title: "T", body: "B", eventId: "e1", createdAt: "2030-01-01T00:00:00.000Z", ttl: 1 };
  it("returns the public fields only, readAt null until read", () => {
    expect(toNotificationRow(item)).toEqual({ id: ID, kind: "ticket_confirmed", title: "T", body: "B", eventId: "e1", createdAt: "2030-01-01T00:00:00.000Z", readAt: null });
  });
  it("shows readAt once read, and leaves out refs the note does not have", () => {
    const { eventId: _gone, ...bare } = item;
    const row = toNotificationRow({ ...bare, readAt: "2030-01-02T00:00:00.000Z" });
    expect(row.readAt).toBe("2030-01-02T00:00:00.000Z");
    expect(row).not.toHaveProperty("eventId");
    expect(row).not.toHaveProperty("orgId");
  });
});

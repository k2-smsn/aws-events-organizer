import { describe, expect, it } from "vitest";
import {
  eventRecalledText, eventReminderText, formatManila, formatPhp, membershipDecidedText, membershipEndedText, membershipRemovedText, feeRefundSentText, isNotificationId, notificationTtl, NOTIFICATION_TTL_DAYS, parseMarkReadBody, paymentRefundingText, refundSentText, ticketCancelledText, ticketConfirmedText, toNotificationRow,
} from "../../../src/lib/notifications/notification-rules";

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

describe("formatPhp", () => {
  it("shows whole centavos as PHP with two decimals", () => {
    expect(formatPhp(15000)).toBe("PHP 150.00");
    expect(formatPhp(2050)).toBe("PHP 20.50");
    expect(formatPhp(5)).toBe("PHP 0.05");
  });
});

describe("ticketCancelledText", () => {
  it("a free ticket: only the cancellation", () => {
    expect(ticketCancelledText("Gala")).toEqual({ kind: "ticket_cancelled", title: "Ticket cancelled", body: "You cancelled your ticket for Gala." });
  });
  it("a paid ticket also says how much is coming back", () => {
    expect(ticketCancelledText("Gala", 15000).body).toBe("You cancelled your ticket for Gala. Your refund of PHP 150.00 is on its way.");
  });
  it("reads well without a title", () => {
    expect(ticketCancelledText(undefined).body).toBe("You cancelled your ticket for the event.");
    expect(ticketCancelledText("", 2000).body).toBe("You cancelled your ticket for the event. Your refund of PHP 20.00 is on its way.");
  });
});

describe("refundSentText", () => {
  it("says SENT, not done, and does not promise when the money arrives", () => {
    const t = refundSentText("Gala", 15000);
    expect(t).toEqual({ kind: "refund_sent", title: "Refund sent", body: "Your refund of PHP 150.00 for Gala was sent. It can take a few days to show in your account." });
    expect(t.body).not.toMatch(/done|complete/i);
  });
  it("reads well without a title", () => {
    expect(refundSentText(undefined, 100).body).toBe("Your refund of PHP 1.00 for the event was sent. It can take a few days to show in your account.");
  });
});

describe("eventRecalledText", () => {
  it("one wording per thing the recall did", () => {
    expect(eventRecalledText("Gala", { outcome: "cancelled" })).toEqual({ kind: "event_recalled", title: "Event recalled", body: "Gala was recalled by its organizers. Your ticket is cancelled." });
    expect(eventRecalledText("Gala", { outcome: "released" }).body).toBe("Gala was recalled by its organizers. Your hold was released.");
    expect(eventRecalledText("Gala", { outcome: "refund", amountCents: 10000 }).body).toBe("Gala was recalled by its organizers. Your refund of PHP 100.00 has started.");
  });
  it("starts with a capital letter when the title is unknown", () => {
    expect(eventRecalledText(undefined, { outcome: "cancelled" }).body).toBe("The event was recalled by its organizers. Your ticket is cancelled.");
  });
});

describe("paymentRefundingText", () => {
  it("tells the student why, by reason", () => {
    expect(paymentRefundingText("Gala", "no_hold")).toEqual({
      kind: "payment_refunding",
      title: "Payment being refunded",
      body: "Your payment for Gala arrived after your hold expired, so it is being refunded.",
    });
    expect(paymentRefundingText("Gala", "event_not_published").body).toBe("Gala is no longer on sale, so your payment is being refunded.");
  });
  it("every other reason gets the plain wording", () => {
    for (const reason of ["counters", "amount_mismatch", "no_membership"] as const) {
      expect(paymentRefundingText("Gala", reason).body, reason).toBe("We could not confirm your ticket for Gala, so your payment is being refunded.");
    }
    expect(paymentRefundingText(undefined, "event_not_published").body).toBe("The event is no longer on sale, so your payment is being refunded.");
  });
});

describe("membershipDecidedText", () => {
  it("approved: names the org, and says to pay the fee only when one is due", () => {
    expect(membershipDecidedText("Robotics Club", "approved", false)).toEqual({ kind: "membership_approved", title: "Application approved", body: "Your application to Robotics Club was approved." });
    expect(membershipDecidedText("Robotics Club", "approved", true).body).toBe("Your application to Robotics Club was approved. Pay the membership fee to become an active member.");
  });
  it("rejected: neutral wording, and the fee flag changes nothing", () => {
    expect(membershipDecidedText("Robotics Club", "rejected", false)).toEqual({ kind: "membership_rejected", title: "Application not approved", body: "Your application to Robotics Club was not approved." });
    expect(membershipDecidedText("Robotics Club", "rejected", true).body).toBe("Your application to Robotics Club was not approved.");
  });
  it("reads well without an org name", () => {
    expect(membershipDecidedText(undefined, "approved", false).body).toBe("Your application to the org was approved.");
    expect(membershipDecidedText("", "rejected", false).body).toBe("Your application to the org was not approved.");
  });
});

describe("formatManila", () => {
  it("shows Philippine time (UTC+8) as 'Sat 1 Jun, 8:00 AM'", () => {
    expect(formatManila("2030-06-01T00:00:00Z")).toBe("Sat 1 Jun, 8:00 AM");
    expect(formatManila("2030-06-01T04:30:00.000Z")).toBe("Sat 1 Jun, 12:30 PM");
    expect(formatManila("2030-06-01T04:00:00Z")).toBe("Sat 1 Jun, 12:00 PM");
    expect(formatManila("2030-06-01T03:59:00Z")).toBe("Sat 1 Jun, 11:59 AM");
  });
  it("the Manila date can be the next day, month or year of the UTC one, and midnight is 12:00 AM", () => {
    expect(formatManila("2030-06-01T16:00:00Z")).toBe("Sun 2 Jun, 12:00 AM");
    expect(formatManila("2030-12-31T16:00:00Z")).toBe("Wed 1 Jan, 12:00 AM");
  });
  it("is plain ASCII (no narrow no-break space before AM or PM)", () => {
    expect(formatManila("2030-06-01T04:30:00Z")).toMatch(/^[\x20-\x7e]+$/);
  });
});

describe("eventReminderText", () => {
  it("names the event and its start in Philippine time", () => {
    expect(eventReminderText("Gala", "2030-06-01T00:00:00Z")).toEqual({
      kind: "event_reminder",
      title: "Event reminder",
      body: "Reminder: Gala starts Sat 1 Jun, 8:00 AM (Philippine time).",
    });
  });
  it("reads well without a title", () => {
    expect(eventReminderText(undefined, "2030-06-01T00:00:00Z").body).toBe("Reminder: your event starts Sat 1 Jun, 8:00 AM (Philippine time).");
  });
});

describe("membershipEndedText", () => {
  it("names the org and does not guess whether the next term is free or paid", () => {
    expect(membershipEndedText("Chess Club")).toEqual({
      kind: "membership_ended",
      title: "Membership ended",
      body: "Your membership in Chess Club has ended. Check the org's page when the next term opens.",
    });
  });
  it("reads well without the org name", () => {
    expect(membershipEndedText(undefined).body).toBe("Your membership in the org has ended. Check the org's page when the next term opens.");
  });
});

describe("membershipRemovedText", () => {
  it("names the org and gives no reason", () => {
    expect(membershipRemovedText("Chess Club")).toEqual({ kind: "membership_removed", title: "Membership removed", body: "You were removed from Chess Club." });
  });
  it("reads well without the org name", () => {
    expect(membershipRemovedText(undefined).body).toBe("You were removed from the org.");
  });
  it("12e: removed inside the fee's window, it also says the fee is coming back", () => {
    expect(membershipRemovedText("Chess Club", 25000).body).toBe("You were removed from Chess Club. Your membership fee of PHP 250.00 will be refunded.");
  });
});

describe("feeRefundSentText (12e)", () => {
  it("names the amount and the org, and reads well without the name", () => {
    expect(feeRefundSentText("Chess Club", 25000)).toEqual({
      kind: "fee_refund_sent",
      title: "Fee refund sent",
      body: "Your membership fee of PHP 250.00 for Chess Club was refunded. It can take a few days to show in your account.",
    });
    expect(feeRefundSentText(undefined, 2000).body).toContain("PHP 20.00 for the org");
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

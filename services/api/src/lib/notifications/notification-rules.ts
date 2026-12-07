// The inbox notes: their wording, the body of mark as read, and the row the API returns.
// No AWS imports on purpose, so a handler can use this without pulling the SDK into its bundle.
import type { RefundReason } from "../payments/payment-rules";

// A note deletes itself (DynamoDB TTL) this many days after it was written.
export const NOTIFICATION_TTL_DAYS = 90;

// "Mark all as read" touches the newest notes only, as many as the web app's bell shows at most.
export const NOTIFICATION_WINDOW = 50;

// Every kind of note: tickets, refunds, recalls, membership decisions and endings, fee refunds and event reminders.
export type NotificationKind =
  | "ticket_confirmed"
  | "ticket_cancelled"
  | "refund_sent"
  | "event_recalled"
  | "payment_refunding"
  | "membership_approved"
  | "membership_rejected"
  | "event_reminder"
  | "membership_ended"
  | "membership_removed"
  | "fee_refund_sent";

export type NotificationText = { kind: NotificationKind; title: string; body: string };

// The wording is fixed when the note is written (an old note keeps its old wording). The event title is optional: the
// webhook reads it best-effort, and a note without it is still correct.
export const ticketConfirmedText = (eventTitle?: string): NotificationText => ({
  kind: "ticket_confirmed",
  title: "Ticket confirmed",
  body: eventTitle ? `Your ticket for ${eventTitle} is confirmed.` : "Your ticket is confirmed.",
});

// Money is stored in whole centavos; a note shows it as "PHP 150.00".
export const formatPhp = (cents: number): string => `PHP ${(cents / 100).toFixed(2)}`;

// A note must still read well when the event title could not be read (the title is looked up best effort).
const theEvent = (eventTitle: string | undefined): string => eventTitle || "the event";
const capitalEvent = (eventTitle: string | undefined): string => eventTitle || "The event";

// The student cancelled their own CONFIRMED ticket. A paid one also says how much is coming back. (A student giving up an
// unpaid hold gets no note.)
export const ticketCancelledText = (eventTitle: string | undefined, refundCents?: number): NotificationText => ({
  kind: "ticket_cancelled",
  title: "Ticket cancelled",
  body: `You cancelled your ticket for ${theEvent(eventTitle)}.${refundCents === undefined ? "" : ` Your refund of ${formatPhp(refundCents)} is on its way.`}`,
});

// Sent, not done. PayMongo has ACCEPTED the refund, but the money can take days to reach the student, and PayMongo can still
// report a failure later. A person then looks at it, and the student is not told again.
export const refundSentText = (eventTitle: string | undefined, amountCents: number): NotificationText => ({
  kind: "refund_sent",
  title: "Refund sent",
  body: `Your refund of ${formatPhp(amountCents)} for ${theEvent(eventTitle)} was sent. It can take a few days to show in your account.`,
});

// What the recall did to this student's ticket.
export type RecallOutcome = { outcome: "cancelled" } | { outcome: "refund"; amountCents: number } | { outcome: "released" };

export const eventRecalledText = (eventTitle: string | undefined, what: RecallOutcome): NotificationText => {
  const tail =
    what.outcome === "cancelled"
      ? "Your ticket is cancelled."
      : what.outcome === "released"
        ? "Your hold was released."
        : `Your refund of ${formatPhp(what.amountCents)} has started.`;
  return { kind: "event_recalled", title: "Event recalled", body: `${capitalEvent(eventTitle)} was recalled by its organizers. ${tail}` };
};

// A payment arrived that could not become a ticket, so it is refunded (the webhook flagged it).
export const paymentRefundingText = (eventTitle: string | undefined, reason: RefundReason): NotificationText => ({
  kind: "payment_refunding",
  title: "Payment being refunded",
  body:
    reason === "no_hold"
      ? `Your payment for ${theEvent(eventTitle)} arrived after your hold expired, so it is being refunded.`
      : reason === "event_not_published"
        ? `${capitalEvent(eventTitle)} is no longer on sale, so your payment is being refunded.`
        : `We could not confirm your ticket for ${theEvent(eventTitle)}, so your payment is being refunded.`,
});

// An officer decided the student's application. An approval into an org that charges a fee says the fee is still to pay (the
// member is not active until then). The org name is read best effort.
export const membershipDecidedText = (orgName: string | undefined, status: "approved" | "rejected", feeDue: boolean): NotificationText =>
  status === "approved"
    ? {
        kind: "membership_approved",
        title: "Application approved",
        body: `Your application to ${orgName || "the org"} was approved.${feeDue ? " Pay the membership fee to become an active member." : ""}`,
      }
    : { kind: "membership_rejected", title: "Application not approved", body: `Your application to ${orgName || "the org"} was not approved.` };

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "Sat 1 Jun, 8:00 AM" in Philippine time. The Philippines is UTC+8 all year (no daylight saving), so the time is shifted by
// hand: no Intl, whose spacing before AM and PM differs between Node versions.
export const formatManila = (iso: string): string => {
  const d = new Date(Date.parse(iso) + 8 * 60 * 60 * 1000);
  const hour = d.getUTCHours();
  const minutes = String(d.getUTCMinutes()).padStart(2, "0");
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${hour % 12 || 12}:${minutes} ${hour < 12 ? "AM" : "PM"}`;
};

// The hourly sweeper's reminder for a confirmed ticket of an event that starts within 24 hours.
export const eventReminderText = (eventTitle: string | undefined, startsAt: string): NotificationText => ({
  kind: "event_reminder",
  title: "Event reminder",
  body: `Reminder: ${eventTitle || "your event"} starts ${formatManila(startsAt)} (Philippine time).`,
});

// The hourly sweeper's note when the org's membership term has ended, for everyone who was a member at that point: every
// approved member of a free term, and the members who paid for a term with a fee. The next term may be free or paid, so the
// wording does not say which. The org name comes with the sweeper's read.
export const membershipEndedText = (orgName: string | undefined): NotificationText => ({
  kind: "membership_ended",
  title: "Membership ended",
  body: `Your membership in ${orgName || "the org"} has ended. Check the org's page when the next term opens.`,
});

// An officer removed the student from the org. No reason is given, and the student may apply again. When the removal falls
// inside the refund window of their fee, the note also says the fee is coming back.
export const membershipRemovedText = (orgName: string | undefined, refundCents?: number): NotificationText => ({
  kind: "membership_removed",
  title: "Membership removed",
  body: `You were removed from ${orgName || "the org"}.${refundCents === undefined ? "" : ` Your membership fee of ${formatPhp(refundCents)} will be refunded.`}`,
});

// PayMongo accepted the refund of a membership fee, from the student's own refund or a removal inside the window. Sent, as
// for a ticket, see refundSentText.
export const feeRefundSentText = (orgName: string | undefined, amountCents: number): NotificationText => ({
  kind: "fee_refund_sent",
  title: "Fee refund sent",
  body: `Your membership fee of ${formatPhp(amountCents)} for ${orgName || "the org"} was refunded. It can take a few days to show in your account.`,
});

// Unix seconds, for the table's TTL attribute.
export const notificationTtl = (now: string): number => Math.floor(Date.parse(now) / 1000) + NOTIFICATION_TTL_DAYS * 24 * 60 * 60;

// An id is "<creation time, ISO UTC>-<8 hex characters>" (see newNotificationId), so text order is time order.
const ID_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z-[0-9a-f]{8}$/;
export const isNotificationId = (value: unknown): value is string => typeof value === "string" && ID_PATTERN.test(value);

export type MarkReadTarget = { id: string } | { all: true };

// Body of POST /me/notifications/read: exactly one of an id or all set to true.
export const parseMarkReadBody = (body: string | undefined): { ok: true; target: MarkReadTarget } | { ok: false; error: string } => {
  let value: unknown;
  try {
    value = JSON.parse(body ?? "");
  } catch {
    return { ok: false, error: "Body must be valid JSON" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return { ok: false, error: "Body must be a JSON object" };
  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (key !== "id" && key !== "all") return { ok: false, error: `Unrecognized key: "${key}"` };
  }
  const hasId = "id" in record;
  const hasAll = "all" in record;
  if (hasId === hasAll) return { ok: false, error: 'Send either {"id": "..."} or {"all": true}' };
  if (hasId) return isNotificationId(record.id) ? { ok: true, target: { id: record.id } } : { ok: false, error: "id: invalid" };
  return record.all === true ? { ok: true, target: { all: true } } : { ok: false, error: "all: must be true" };
};

export type NotificationRow = {
  id: string;
  kind: string;
  title: string;
  body: string;
  eventId?: string;
  orgId?: string;
  createdAt: string;
  readAt: string | null;
};

// A stored note as the API returns it. readAt is null until the note is read; eventId and orgId (where the note points to)
// are left out when the note has none.
export const toNotificationRow = (item: Record<string, unknown>): NotificationRow => ({
  id: item.id as string,
  kind: item.kind as string,
  title: item.title as string,
  body: item.body as string,
  ...(item.eventId !== undefined && { eventId: item.eventId as string }),
  ...(item.orgId !== undefined && { orgId: item.orgId as string }),
  createdAt: item.createdAt as string,
  readAt: (item.readAt as string | undefined) ?? null,
});

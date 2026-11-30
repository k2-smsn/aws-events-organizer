// The inbox notes of Step 10: their wording, the body of "mark as read", and the row the API returns.
// No AWS imports on purpose: a handler can use this without pulling the SDK into its bundle.

// A note deletes itself (DynamoDB TTL) this many days after it was written.
export const NOTIFICATION_TTL_DAYS = 90;

// "Mark all as read" touches the newest notes only, as many as the web app's bell shows at most.
export const NOTIFICATION_WINDOW = 50;

// Step 10a has one kind; 10b adds the rest.
export type NotificationKind = "ticket_confirmed";

export type NotificationText = { kind: NotificationKind; title: string; body: string };

// The wording is fixed when the note is written (an old note keeps its old wording). The event title is optional: the
// webhook reads it best-effort, and a note without it is still correct.
export const ticketConfirmedText = (eventTitle?: string): NotificationText => ({
  kind: "ticket_confirmed",
  title: "Ticket confirmed",
  body: eventTitle ? `Your ticket for ${eventTitle} is confirmed.` : "Your ticket is confirmed.",
});

// Unix seconds, for the table's TTL attribute.
export const notificationTtl = (now: string): number => Math.floor(Date.parse(now) / 1000) + NOTIFICATION_TTL_DAYS * 24 * 60 * 60;

// An id is "<creation time, ISO UTC>-<8 hex characters>" (see newNotificationId), so text order is time order.
const ID_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z-[0-9a-f]{8}$/;
export const isNotificationId = (value: unknown): value is string => typeof value === "string" && ID_PATTERN.test(value);

export type MarkReadTarget = { id: string } | { all: true };

// Body of POST /me/notifications/read: exactly one of { id } or { all: true }.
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

import type { InboxNote } from "../api/types";

// ---- The bell and the inbox ----

// The bell reads the newest 50 notes: the same window the API's "mark all as read" covers (NOTIFICATION_WINDOW).
export const BELL_WINDOW = 50;
// The bell asks again every 2 minutes while the tab is visible (and when the tab comes back into view).
export const BELL_POLL_MS = 120_000;

// The number on the bell: nothing when all is read; "50+" when the whole window is unread and older notes exist.
export const bellBadge = (unreadCount: number, hasMore: boolean): string | null => {
  if (unreadCount <= 0) return null;
  return unreadCount >= BELL_WINDOW && hasMore ? `${BELL_WINDOW}+` : String(unreadCount);
};

// What a screen reader hears for the bell.
export const bellLabel = (badge: string | null): string => (badge ? `Notifications, ${badge} unread` : "Notifications");

// Where a note leads when clicked: its event, or its org for a membership note, or nowhere.
export const noteLink = (note: Pick<InboxNote, "eventId" | "orgId">): string | null => {
  if (note.eventId) return `/events/${encodeURIComponent(note.eventId)}`;
  if (note.orgId) return `/orgs/${encodeURIComponent(note.orgId)}`;
  return null;
};

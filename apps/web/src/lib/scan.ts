import type { EventCard, Membership } from "../api/types";
import { formatDateTime } from "./format";

// ---- Who sees the Scan screen, and which events it lists ----

// Same window as the API (services/api/src/lib/check-in.ts): check-in opens this many hours before an event starts and
// closes when it ends. The server decides on every scan; this only decides which events the picker offers.
export const CHECK_IN_LEAD_HOURS = 3;
const HOUR_MS = 3_600_000;

// events.checkin or events.manage in an org lets someone scan there (the Director holds every permission, and the API
// sends no permissions for a membership that is not approved).
export const canCheckIn = (membership: Pick<Membership, "permissions">): boolean =>
  membership.permissions.includes("events.checkin") || membership.permissions.includes("events.manage");

export const scanOrgIds = (memberships: Pick<Membership, "orgId" | "permissions">[]): string[] => [
  ...new Set(memberships.filter(canCheckIn).map((m) => m.orgId)),
];

type Window = Pick<EventCard, "status" | "startsAt" | "endsAt">;

export const isOpenForCheckIn = (event: Window, nowMs: number): boolean => {
  if (event.status !== "published") return false;
  const opens = Date.parse(event.startsAt) - CHECK_IN_LEAD_HOURS * HOUR_MS;
  const closes = Date.parse(event.endsAt);
  return nowMs >= opens && nowMs <= closes;
};

// The events to offer: published, inside the check-in window right now, each once, soonest first.
export const openEvents = (events: EventCard[], nowMs: number): EventCard[] => {
  const seen = new Set<string>();
  return events
    .filter((event) => isOpenForCheckIn(event, nowMs) && !seen.has(event.eventId) && seen.add(event.eventId))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
};

// ---- What a scan shows ----

// The scanner screen shows green or red, a short title and an optional reason line.
export type ScanOutcome = { ok: boolean; title: string; detail: string | null };

const text = (data: unknown, key: string): string | null => {
  if (data && typeof data === "object" && key in data) {
    const value = (data as Record<string, unknown>)[key];
    if (typeof value === "string" && value) return value;
  }
  return null;
};

// status and body of the API's answer to POST /events/{eventId}/check-in.
export const scanOutcome = (status: number, data: unknown): ScanOutcome => {
  if (status === 200) return { ok: true, title: "Checked in", detail: null };
  const message = text(data, "error");
  switch (text(data, "result")) {
    case "already_used": {
      const when = text(data, "checkedInAt");
      return { ok: false, title: "Already used", detail: when ? `Checked in ${formatDateTime(when)}` : null };
    }
    case "invalid_code":
      return { ok: false, title: "Not a valid code", detail: null };
    case "wrong_event":
      return { ok: false, title: "Wrong event", detail: "This ticket is for a different event" };
    case "not_valid":
      return { ok: false, title: "Not a valid ticket", detail: null };
    case "outside_window":
      return { ok: false, title: "Not open for check-in", detail: message };
    case "forbidden":
      return { ok: false, title: "Not allowed", detail: message };
  }
  if (status === 404) return { ok: false, title: "Event not found", detail: null };
  if (status === 503) return { ok: false, title: "Please scan again", detail: "The server was busy." };
  return { ok: false, title: "Something went wrong", detail: message ?? `Request failed (${status})` };
};

// The phone could not reach the server at all: the scan may or may not have been saved.
export const noConnectionOutcome: ScanOutcome = {
  ok: false,
  title: "No connection",
  detail: "The server could not be reached. The ticket may or may not have been checked in: scan it again to find out.",
};

// The camera keeps seeing the QR code of the person who was just checked in. For a moment after the officer taps
// "Scan next", the same code is ignored, so a green result is never followed by a red "already used" for the same person.
export const REPEAT_IGNORE_MS = 3000;
export const isRepeatScan = (last: { code: string; at: number } | null, code: string, nowMs: number): boolean =>
  last !== null && last.code === code && nowMs - last.at < REPEAT_IGNORE_MS;

// A plain sentence for a camera that did not start (the officer can still paste the code).
export const cameraProblem = (err: unknown): string => {
  const raw = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/notallowed|permission|denied/i.test(raw)) return "The camera is blocked. Allow the camera for this site in the browser settings, or paste the code below.";
  if (/notfound|not found|overconstrained/i.test(raw)) return "No camera was found on this device. You can paste the code below.";
  return "The camera could not start. You can paste the code below.";
};

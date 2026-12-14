// ADD TO CALENDAR
// An event as a calendar file (.ics, which Apple Calendar and Outlook open) and as a Google Calendar link (an .ics
// download opens badly on many Android phones). Both are built in the browser from the event page's data.

export type CalendarEvent = {
  eventId: string;
  title: string;
  startsAt: string;
  endsAt: string;
  location: string;
  description: string | null;
  url: string;
};

// An ISO time in the calendar's UTC form, such as 20261214T100000Z.
const utcStamp = (iso: string): string => new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

// Text in an .ics field: a backslash, semicolon and comma are escaped, and a line break is written as \n.
const icsText = (text: string): string => text.replace(/\\/g, "\\\\").replace(/;/g, "\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

// An .ics line may be at most 75 bytes. A longer one goes on in the next line, which starts with a space. Bytes, not
// characters, are counted, so a name with accents or emoji is never cut inside a character.
const fold = (line: string): string => {
  const encoder = new TextEncoder();
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    const limit = parts.length === 0 ? 75 : 74;
    if (bytes + size > limit) {
      parts.push(current);
      current = char;
      bytes = size;
    } else {
      current += char;
      bytes += size;
    }
  }
  parts.push(current);
  return parts.join("\r\n ");
};

// The text under the event: its description, then the link back to its page.
const detailsOf = (event: CalendarEvent): string => (event.description?.trim() ? `${event.description.trim()}\n\n${event.url}` : event.url);

// The whole .ics file, lines ending in CRLF as the format asks. The UID stays the same for an event, so saving it twice
// updates the calendar entry instead of adding a second one.
export const icsFile = (event: CalendarEvent, nowIso: string): string =>
  [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Org Events//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${event.eventId}@org-events`,
    `DTSTAMP:${utcStamp(nowIso)}`,
    `DTSTART:${utcStamp(event.startsAt)}`,
    `DTEND:${utcStamp(event.endsAt)}`,
    `SUMMARY:${icsText(event.title)}`,
    `LOCATION:${icsText(event.location)}`,
    `DESCRIPTION:${icsText(detailsOf(event))}`,
    `URL:${event.url}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ]
    .map(fold)
    .join("\r\n") + "\r\n";

// The file name: the title in lower case letters and digits joined by dashes, such as open-lab.ics.
export const icsFileName = (title: string): string => `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event"}.ics`;

// Google's add-event page, filled in. The description is cut to 500 characters, so the link stays a sensible length.
export const googleCalendarUrl = (event: CalendarEvent): string => {
  const details = detailsOf({ ...event, description: event.description ? event.description.slice(0, 500) : null });
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: event.title,
    dates: `${utcStamp(event.startsAt)}/${utcStamp(event.endsAt)}`,
    details,
    location: event.location,
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
};

import { describe, expect, it } from "vitest";
import { googleCalendarUrl, icsFile, icsFileName, type CalendarEvent } from "../src/lib/calendar";

const OPEN_LAB: CalendarEvent = {
  eventId: "evt-open-lab",
  title: "Open Lab",
  startsAt: "2026-12-14T10:00:00.000Z",
  endsAt: "2026-12-14T12:30:00.000Z",
  location: "Room 204, Main Building",
  description: "Bring a laptop; snacks are free.\nAll levels welcome.",
  url: "https://example.com/events/evt-open-lab",
};

describe("icsFile", () => {
  const file = icsFile(OPEN_LAB, "2026-12-14T02:00:00.000Z");
  const lines = file.split("\r\n");

  it("is one event with CRLF line ends and the times in UTC", () => {
    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(file.endsWith("END:VCALENDAR\r\n")).toBe(true);
    expect(lines).toContain("DTSTART:20261214T100000Z");
    expect(lines).toContain("DTEND:20261214T123000Z");
    expect(lines).toContain("DTSTAMP:20261214T020000Z");
    expect(lines).toContain("UID:evt-open-lab@org-events");
  });

  it("escapes commas, semicolons and line breaks in text (read with folded lines joined)", () => {
    expect(lines).toContain("LOCATION:Room 204\\, Main Building");
    expect(file.replace(/\r\n /g, "")).toContain("DESCRIPTION:Bring a laptop\; snacks are free.\\nAll levels welcome.\\n\\nhttps://");
  });

  it("folds a long line at 75 bytes, counting a multi-byte character whole", () => {
    const long = icsFile({ ...OPEN_LAB, title: "ñ".repeat(60), description: null }, "2026-12-14T02:00:00.000Z");
    const encoder = new TextEncoder();
    for (const line of long.split("\r\n")) expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    const summary = long.slice(long.indexOf("SUMMARY:"), long.indexOf("\r\nLOCATION:"));
    expect(summary.replace(/\r\n /g, "")).toBe(`SUMMARY:${"ñ".repeat(60)}`);
  });

  it("uses the link alone when there is no description", () => {
    expect(icsFile({ ...OPEN_LAB, description: null }, "2026-12-14T02:00:00.000Z")).toContain("DESCRIPTION:https://example.com/events/evt-open-lab\r\n");
  });
});

describe("icsFileName", () => {
  it("turns the title into a plain file name", () => {
    expect(icsFileName("Open Lab")).toBe("open-lab.ics");
    expect(icsFileName("  Hack Night #3! ")).toBe("hack-night-3.ics");
    expect(icsFileName("✨")).toBe("event.ics");
  });
});

describe("googleCalendarUrl", () => {
  it("fills in the title, times, place and details", () => {
    const url = new URL(googleCalendarUrl(OPEN_LAB));
    expect(url.origin + url.pathname).toBe("https://calendar.google.com/calendar/render");
    expect(url.searchParams.get("action")).toBe("TEMPLATE");
    expect(url.searchParams.get("text")).toBe("Open Lab");
    expect(url.searchParams.get("dates")).toBe("20261214T100000Z/20261214T123000Z");
    expect(url.searchParams.get("location")).toBe("Room 204, Main Building");
    expect(url.searchParams.get("details")?.endsWith("https://example.com/events/evt-open-lab")).toBe(true);
  });

  it("cuts a long description to 500 characters", () => {
    const url = new URL(googleCalendarUrl({ ...OPEN_LAB, description: "x".repeat(2000) }));
    expect(url.searchParams.get("details")).toBe(`${"x".repeat(500)}\n\n${OPEN_LAB.url}`);
  });
});

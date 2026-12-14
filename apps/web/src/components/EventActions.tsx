import { CalendarPlus, Download, Share2 } from "lucide-react";
import type { EventDetail } from "../api/types";
import { googleCalendarUrl, icsFile, icsFileName, type CalendarEvent } from "../lib/calendar";
import { showToast } from "../toast";
import { quietButton } from "./ui";

const linkOf = (eventId: string) => `${window.location.origin}/events/${encodeURIComponent(eventId)}`;

// A phone opens its own share sheet. A computer copies the link instead. Closing the share sheet is not an error. The
// link opens only for a signed-in person, and a members-only event still refuses a non-member.
const share = async (event: EventDetail) => {
  const url = linkOf(event.eventId);
  if (typeof navigator.share === "function") {
    try {
      await navigator.share({ title: event.title, url });
      return;
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      // Any other refusal falls through to copying.
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    showToast("Link copied.");
  } catch {
    showToast("Could not copy the link.");
  }
};

const download = (event: CalendarEvent) => {
  const blob = new Blob([icsFile(event, new Date().toISOString())], { type: "text/calendar;charset=utf-8" });
  const href = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = href;
  a.download = icsFileName(event.title);
  a.click();
  setTimeout(() => URL.revokeObjectURL(href), 1000);
};

const small = `${quietButton} min-h-9 px-3 text-brand hover:text-brand-hover`;

// The row under an event's facts: Share for every event, and the two calendar choices while it is still to come and
// not recalled.
export const EventActions = ({ event, ended }: { event: EventDetail; ended: boolean }) => {
  const calendarEvent: CalendarEvent = {
    eventId: event.eventId,
    title: event.title,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    location: event.location,
    description: event.description ?? null,
    url: linkOf(event.eventId),
  };
  const showCalendar = !ended && event.status !== "recalled";
  return (
    <div className="-mx-3 flex flex-wrap items-center gap-1" role="group" aria-label="Event actions">
      <button type="button" className={small} onClick={() => void share(event)}>
        <Share2 className="h-4 w-4" aria-hidden="true" />
        Share
      </button>
      {showCalendar && (
        <>
          <a className={small} href={googleCalendarUrl(calendarEvent)} target="_blank" rel="noopener noreferrer">
            <CalendarPlus className="h-4 w-4" aria-hidden="true" />
            Google Calendar
          </a>
          <button type="button" className={small} onClick={() => download(calendarEvent)}>
            <Download className="h-4 w-4" aria-hidden="true" />
            Download .ics
          </button>
        </>
      )}
    </div>
  );
};

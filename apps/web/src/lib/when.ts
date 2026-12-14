// HOW SOON AN EVENT STARTS
// A short word shown before an event's date on cards and tickets, so "Today" stands out in a list of dates. Days are
// calendar days in the viewer's own time zone, the same zone formatDateTime shows dates in.

const DAY_MS = 86_400_000;

// Midnight UTC of the calendar day a moment falls on in the time zone, so two days can be subtracted. en-CA writes the
// date as `2026-12-14`.
const dayOf = (ms: number, timeZone?: string): number =>
  Date.parse(`${new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(ms)}T00:00:00Z`);

// "Happening now" between the start and the end, then "Today", "Tomorrow" or "In 3 days" up to six days ahead. null for an
// event that has ended, or one a week or more away, where the date alone reads better.
export const soonWord = (startsAt: string, endsAt: string | null, nowMs: number, timeZone?: string): string | null => {
  const start = Date.parse(startsAt);
  if (Number.isNaN(start)) return null;
  if (start <= nowMs) {
    const end = endsAt ? Date.parse(endsAt) : Number.NaN;
    return end > nowMs ? "Happening now" : null;
  }
  const days = Math.round((dayOf(start, timeZone) - dayOf(nowMs, timeZone)) / DAY_MS);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return days < 7 ? `In ${days} days` : null;
};

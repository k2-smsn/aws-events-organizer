// ---- Dates typed by officers ----
// Officers type dates and times in Philippine time (UTC+8, no daylight saving), whatever zone the browser is in.
// The API stores ISO UTC strings. A <input type="datetime-local"> value looks like "2026-12-05T18:30".

const PH_OFFSET_MS = 8 * 3_600_000;

// ISO UTC -> the input value in Philippine time; empty for null.
export const toPhInput = (iso: string | null): string => (iso ? new Date(Date.parse(iso) + PH_OFFSET_MS).toISOString().slice(0, 16) : "");

// The input value (Philippine time) -> ISO UTC, or null when it is not a complete date and time.
export const fromPhInput = (value: string): string | null => {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const ms = Date.parse(`${value}:00+08:00`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
};

// An ISO time shown in Philippine time, for officer screens ("Dec 5, 2026, 6:30 PM PHT").
export const formatPh = (iso: string): string =>
  `${new Date(iso).toLocaleString("en-US", { timeZone: "Asia/Manila", dateStyle: "medium", timeStyle: "short" })} PHT`;

// EVENT CARD LOOK
// An event without a cover still gets a picture band, so a grid of cards looks even. The band is one of four gradients
// made only from the theme's colours, chosen by the event id: the same event always has the same band, and neighbours
// usually differ.

export const BANDS = [
  "from-brand to-info",
  "from-info via-brand to-brand-hover",
  "from-brand-hover via-brand to-success",
  "from-success to-brand",
] as const;

// A small, steady hash of the id (FNV-1a), so the choice never changes between visits.
export const bandOf = (eventId: string): (typeof BANDS)[number] => {
  let hash = 0x811c9dc5;
  for (let i = 0; i < eventId.length; i++) {
    hash ^= eventId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return BANDS[hash % BANDS.length];
};

// The two lines of the date tile on a card: the short month in capitals and the day of the month, in the viewer's own
// time zone like every other date. Empty strings for a broken date.
export const dateTile = (iso: string, timeZone?: string): { month: string; day: string } => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return { month: "", day: "" };
  return {
    month: date.toLocaleString("en-US", { month: "short", timeZone }).toUpperCase(),
    day: date.toLocaleString("en-US", { day: "numeric", timeZone }),
  };
};

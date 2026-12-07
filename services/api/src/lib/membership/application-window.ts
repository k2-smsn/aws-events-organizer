// Where an org is in its optional application window (applicationsOpenAt / applicationsCloseAt).
// A missing or null date means that side of the window is unbounded.
//   "not-open-yet" : now is before applicationsOpenAt (the org is hidden from most people, apply answers 404)
//   "closed"       : now is at or after applicationsCloseAt (apply answers 403)
//   "open"         : applications are accepted
// ISO UTC strings sort correctly as plain text, so string comparison is enough.
// If the dates are inconsistent (close before open) "not-open-yet" wins, as it always did.
export type WindowDates = { applicationsOpenAt?: string | null; applicationsCloseAt?: string | null };
export type WindowState = "not-open-yet" | "open" | "closed";

export const applicationWindow = (org: WindowDates, now: string): WindowState => {
  if (org.applicationsOpenAt && now < org.applicationsOpenAt) return "not-open-yet";
  if (org.applicationsCloseAt && now >= org.applicationsCloseAt) return "closed";
  return "open";
};
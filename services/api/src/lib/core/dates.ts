// Parses an optional date field into a UTC ISO string.
// Returns null if the field is absent, undefined if it is present but invalid.
export const parseDate = (value: unknown): string | null | undefined => {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
};
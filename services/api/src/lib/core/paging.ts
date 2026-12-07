// Query-string parsing and cursors for the event lists

export const DEFAULT_PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

export type ListQuery = { limit: number; past: boolean; cursor?: Record<string, string> };

// A cursor is DynamoDB's LastEvaluatedKey, JSON-encoded as base64url. It must hold exactly the key
// attributes of the index being read (all strings); anything else is rejected, so a client cannot
// send DynamoDB arbitrary start keys.
export const encodeCursor = (key: Record<string, unknown>): string => Buffer.from(JSON.stringify(key)).toString("base64url");

export const decodeCursor = (text: string, attrs: readonly string[]): Record<string, string> | null => {
  try {
    const value: unknown = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
    if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record);
    if (keys.length !== attrs.length) return null;
    const out: Record<string, string> = {};
    for (const attr of attrs) {
      const v = record[attr];
      if (typeof v !== "string" || v === "") return null;
      out[attr] = v;
    }
    return out;
  } catch {
    return null;
  }
};

// Reads ?limit, ?past and ?cursor. Returns an error message for a 400 response when one is invalid.
export const parseListQuery = (
  qs: Record<string, string | undefined> | undefined,
  cursorAttrs: readonly string[]
): { ok: true; query: ListQuery } | { ok: false; error: string } => {
  let limit = DEFAULT_PAGE_SIZE;
  if (qs?.limit !== undefined) {
    if (!/^\d+$/.test(qs.limit)) return { ok: false, error: `limit: must be a whole number from 1 to ${MAX_PAGE_SIZE}` };
    limit = Number(qs.limit);
    if (limit < 1 || limit > MAX_PAGE_SIZE) return { ok: false, error: `limit: must be a whole number from 1 to ${MAX_PAGE_SIZE}` };
  }
  if (qs?.past !== undefined && qs.past !== "true" && qs.past !== "false") {
    return { ok: false, error: "past: must be true or false" };
  }
  const query: ListQuery = { limit, past: qs?.past === "true" };
  if (qs?.cursor !== undefined) {
    const cursor = decodeCursor(qs.cursor, cursorAttrs);
    if (!cursor) return { ok: false, error: "cursor: invalid" };
    query.cursor = cursor;
  }
  return { ok: true, query };
};
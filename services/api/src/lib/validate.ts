import type { z } from "zod";

export type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

// Parses a raw request body string as JSON, then validates it against a Zod schema.
// On failure, returns a short message for a 400 response (first problem only).
export const parseBody = <T>(raw: string | undefined, schema: z.ZodType<T>): ParseResult<T> => {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? "");
  } catch {
    return { ok: false, error: "Body must be valid JSON" };
  }

  const result = schema.safeParse(value);
  if (result.success) return { ok: true, data: result.data };

  const issue = result.error.issues[0];
  const path = issue.path.map(String).join(".");
  return { ok: false, error: path ? `${path}: ${issue.message}` : issue.message };
};
import { z } from "zod";
import { CONTROL_CHARS_MESSAGE, hasControlChars } from "../core/text";
import { normalizeName } from "../core/keys";
import { DIRECTOR_ROLE_TITLE, PERMISSIONS } from "./permissions";

// Validation shared by creating and editing a role.
// Zod lives only in this file (and org-names.ts), so a handler that just needs keys or messages
// never pulls it into its bundle.
export const titleSchema = z
  .string()
  .trim()
  .min(2, "must be 2-40 characters")
  .max(40, "must be 2-40 characters")
  .refine((t) => !hasControlChars(t), CONTROL_CHARS_MESSAGE)
  .refine((t) => normalizeName(t) !== normalizeName(DIRECTOR_ROLE_TITLE), "that title is reserved");

export const permissionsSchema = z
  .array(z.enum(PERMISSIONS, { message: "unknown permission" }))
  .min(1, "choose at least one permission")
  .transform((list) => [...new Set(list)]); // drop accidental duplicates
import { z } from "zod";
import { CONTROL_CHARS_MESSAGE, hasControlChars } from "../core/text";

// Shared by create and update so both enforce the same length rules.
// Zod lives only here and in roles.ts; key builders are in keys.ts.
export const orgNameSchema = z
  .string()
  .trim()
  .min(2, "must be 2-80 characters")
  .max(80, "must be 2-80 characters")
  .refine((t) => !hasControlChars(t), CONTROL_CHARS_MESSAGE);
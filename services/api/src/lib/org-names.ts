import { z } from "zod";

// Shared by create and update so both enforce the same length rules.
// Zod lives only here and in roles.ts; key builders are in keys.ts.
export const orgNameSchema = z
  .string()
  .trim()
  .min(2, "must be 2-80 characters")
  .max(80, "must be 2-80 characters");
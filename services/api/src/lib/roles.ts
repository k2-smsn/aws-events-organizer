import { z } from "zod";
import { PERMISSIONS } from "./permissions";

// Lowercases, trims and collapses inner spaces. Two titles are "the same" if this gives the same text.
export const normalizeTitle = (title: string): string => title.trim().toLowerCase().replace(/\s+/g, " ");

// Validation shared by creating and editing a role.
export const titleSchema = z
  .string()
  .trim()
  .min(2, "must be 2-40 characters")
  .max(40, "must be 2-40 characters")
  .refine((t) => normalizeTitle(t) !== "director", "that title is reserved");

export const permissionsSchema = z
  .array(z.enum(PERMISSIONS, { message: "unknown permission" }))
  .min(1, "choose at least one permission")
  .transform((list) => [...new Set(list)]); // drop accidental duplicates

// A role is stored as two items in the org's partition:
//   the role itself  (SK = ROLE#<roleId>)
//   a title guard    (SK = ROLETITLE#<normalized title>), which exists only so two roles can't share a title
export const roleKey = (orgId: string, roleId: string) => ({ PK: `ORG#${orgId}`, SK: `ROLE#${roleId}` });
export const titleKey = (orgId: string, title: string) => ({
  PK: `ORG#${orgId}`,
  SK: `ROLETITLE#${normalizeTitle(title)}`,
});

// Shown when someone tries to change the Director's role. Only an admin can, by reassigning the Director.
export const DIRECTOR_LOCKED_MESSAGE = "The Director's role can only be changed by an admin reassigning the Director";
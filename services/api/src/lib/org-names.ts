import { z } from "zod";

// Org names must be unique ignoring case and extra spaces.
export function normalizeOrgName(name: string): string {
  return name.trim().replace(/\s+/g, " ").toLowerCase();
}

// Shared by create and update so both enforce the same length rules.
export const orgNameSchema = z
  .string()
  .trim()
  .min(2, "must be 2-80 characters")
  .max(80, "must be 2-80 characters");

// Key of the org's META item.
export const orgMetaKey = (orgId: string) => ({ PK: `ORG#${orgId}`, SK: "META" });

// Key of the uniqueness guard item for a name. Exists only to enforce unique names.
export const orgNameKey = (name: string) => ({
  PK: `ORGNAME#${normalizeOrgName(name)}`,
  SK: "GUARD",
});
import { z } from "zod";
import { VISIBILITIES } from "./event-model";
import { tierSchema } from "./events";

// Zod schemas for the tier endpoints. They live in their own file on purpose (top-level Zod calls are kept
// by esbuild in every bundle that imports the file), so only the tier handlers pull them in.

// Body of POST, which adds, and PUT, which replaces, for one tier: the same fields as a tier in createEventSchema, but
// strict, so unknown keys such as taken, sold or tierId are rejected instead of silently dropped.
// Which price fields are required depends on the event's visibility, so the handler checks that with checkTierPrices once
// it has read the event.
export const tierBodySchema = z.strictObject(tierSchema.shape);

// Body of PUT /orgs/{orgId}/events/{eventId}/visibility: the new visibility plus the prices of EVERY tier
// (a visibility change changes which price fields each tier needs). Name and capacity are not part of it.
export const setVisibilitySchema = z.strictObject({
  visibility: z.enum(VISIBILITIES, { message: "must be public, members or both" }),
  tiers: z
    .array(
      z.strictObject({
        tierId: z.string().min(1, "is required").max(64, "is too long"),
        memberPriceCents: tierSchema.shape.memberPriceCents,
        nonMemberPriceCents: tierSchema.shape.nonMemberPriceCents,
        earlyBird: tierSchema.shape.earlyBird,
      })
    )
    .min(1, "send the prices of every tier")
    .max(10, "at most 10 tiers"),
});
import { z } from "zod";
import { CONTROL_CHARS_MESSAGE, hasControlChars } from "../core/text";
import { parseDate } from "../core/dates";
import { pricesFor, VISIBILITIES } from "./event-model";
import { normalizeName } from "../core/keys";
import { MIN_PAID_PRICE_CENTS } from "../payments/payment-rules";

// Validation for creating an event with its tiers.
// Zod lives only in this file, roles.ts and org-names.ts.

// A valid date-time string, converted to a UTC ISO string.
const dateTime = z
  .string()
  .refine((v) => typeof parseDate(v) === "string", "must be a valid date and time")
  .transform((v) => parseDate(v) as string);

// Whole centavos. 0 means free.
const centavos = z
  .number()
  .int("must be a whole number of centavos")
  .min(0, "cannot be negative")
  .max(10_000_000, "is too large")
  // A paid price must be payable online: 0 (free) or at least the minimum (PHP 20.00).
  .refine((v) => v === 0 || v >= MIN_PAID_PRICE_CENTS, `must be 0 (free) or at least ${MIN_PAID_PRICE_CENTS} centavos (PHP ${MIN_PAID_PRICE_CENTS / 100})`);

export const tierSchema = z.object({
  name: z.string().trim().min(1, "must be 1-60 characters").max(60, "must be 1-60 characters").refine((t) => !hasControlChars(t), CONTROL_CHARS_MESSAGE),
  capacity: z.number().int("must be a whole number").min(1, "must be at least 1").max(100_000, "is too large"),
  memberPriceCents: centavos.optional(),
  nonMemberPriceCents: centavos.optional(),
  earlyBird: z
    .object({
      until: dateTime,
      memberPriceCents: centavos.optional(),
      nonMemberPriceCents: centavos.optional(),
    })
    .optional(),
});

// Field rules shared by creating and editing an event.
const titleField = z.string().trim().min(2, "must be 2-120 characters").max(120, "must be 2-120 characters").refine((t) => !hasControlChars(t), CONTROL_CHARS_MESSAGE);
const descriptionField = z.string().trim().max(2000, "must be at most 2000 characters").refine((t) => !hasControlChars(t), CONTROL_CHARS_MESSAGE);
const locationField = z.string().trim().min(2, "must be 2-200 characters").max(200, "must be 2-200 characters").refine((t) => !hasControlChars(t), CONTROL_CHARS_MESSAGE);

const refundPolicySchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("none") }),
  z.object({
    type: z.literal("until-days-before"),
    days: z.number().int("must be a whole number").min(0, "must be 0-365").max(365, "must be 0-365"),
  }),
]);

export const createEventSchema = z
  .object({
    title: titleField,
    description: descriptionField.default(""),
    location: locationField,
    startsAt: dateTime,
    endsAt: dateTime,
    visibility: z.enum(VISIBILITIES, { message: "must be public, members or both" }),
    status: z.enum(["draft", "published"], { message: "must be draft or published" }).default("draft"),
    refundPolicy: refundPolicySchema.default({ type: "none" }),
    tiers: z.array(tierSchema).min(1, "add at least one tier").max(10, "at most 10 tiers"),
  })
  // Rules that compare several fields. They run only after every field above is valid.
  .superRefine((ev, ctx) => {
    const add = (path: (string | number)[], message: string) => ctx.addIssue({ code: "custom", path, message });

    if (ev.endsAt <= ev.startsAt) add(["endsAt"], "must be after startsAt");

    const need = pricesFor(ev.visibility);
    const rule = `when visibility is '${ev.visibility}'`;

    // A price object (a tier or its early bird) must carry exactly the price fields the visibility uses.
    const checkPrices = (
      path: (string | number)[],
      p: { memberPriceCents?: number; nonMemberPriceCents?: number }
    ) => {
      if (need.member && p.memberPriceCents === undefined) add([...path, "memberPriceCents"], `is required ${rule}`);
      if (!need.member && p.memberPriceCents !== undefined) add([...path, "memberPriceCents"], `is not used ${rule}`);
      if (need.nonMember && p.nonMemberPriceCents === undefined)
        add([...path, "nonMemberPriceCents"], `is required ${rule}`);
      if (!need.nonMember && p.nonMemberPriceCents !== undefined)
        add([...path, "nonMemberPriceCents"], `is not used ${rule}`);
    };

    const seen = new Set<string>();
    ev.tiers.forEach((tier, i) => {
      const key = normalizeName(tier.name);
      if (seen.has(key)) add(["tiers", i, "name"], "tier names must be unique");
      seen.add(key);

      checkPrices(["tiers", i], tier);

      const eb = tier.earlyBird;
      if (!eb) return;
      checkPrices(["tiers", i, "earlyBird"], eb);
      if (eb.until >= ev.startsAt) add(["tiers", i, "earlyBird", "until"], "must be before the event starts");
      // An early-bird price must be a real discount.
      if (eb.memberPriceCents !== undefined && tier.memberPriceCents !== undefined && eb.memberPriceCents >= tier.memberPriceCents)
        add(["tiers", i, "earlyBird", "memberPriceCents"], "must be lower than the regular price");
      if (
        eb.nonMemberPriceCents !== undefined &&
        tier.nonMemberPriceCents !== undefined &&
        eb.nonMemberPriceCents >= tier.nonMemberPriceCents
      )
        add(["tiers", i, "earlyBird", "nonMemberPriceCents"], "must be lower than the regular price");
    });
  });

// Body of PATCH /orgs/{orgId}/events/{eventId}. Every field is optional, but at least one must be sent.
// strictObject rejects unknown keys, so a client sending "visibility", "tiers" or "status" gets an error
// instead of having the field silently ignored. Rules that need the stored event (end after start,
// early-bird dates) are checked in the handler with checkEventTimes.
export const updateEventSchema = z
  .strictObject({
    title: titleField.optional(),
    description: descriptionField.optional(),
    location: locationField.optional(),
    startsAt: dateTime.optional(),
    endsAt: dateTime.optional(),
    refundPolicy: refundPolicySchema.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "provide at least one field to change");
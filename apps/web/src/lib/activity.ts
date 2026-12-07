import type { LogValue } from "../api/types";
import { describeRefund, formatPhp, visibilityLabel } from "./format";
import { formatPh } from "./ph-time";

// THE ACTIVITY TAB
// The org's log. The API gives each entry its sentence, such as Ben approved Dan's application, and the stored fields.
// This turns the field names and values into words. Money arrives already as PHP 150.00, because the API formats fields
// ending in Cents.

const LABELS: Record<string, string> = {
  name: "Name",
  description: "Description",
  applicationsOpenAt: "Applications open",
  applicationsCloseAt: "Applications close",
  membershipFeeCents: "Membership fee",
  membershipExpiresAt: "Paid memberships end",
  title: "Title",
  location: "Location",
  startsAt: "Starts",
  endsAt: "Ends",
  refundPolicy: "Refunds",
  visibility: "Who can buy",
  capacity: "Capacity",
  priceCents: "Price",
  memberPriceCents: "Member price",
  nonMemberPriceCents: "Price for others",
  earlyBird: "Early bird",
  permissions: "Permissions",
  roleTitle: "Role",
  reason: "Reason",
  event: "Event",
  tiers: "Tiers",
  status: "Status",
};

// A field's name in words. A tier's field comes as the tier name and the field, so General.priceCents reads General: price.
// An unknown name is shown as it is, so a new field still shows, just less nicely.
export const fieldLabel = (field: string): string => {
  const dot = field.lastIndexOf(".");
  if (dot > 0) {
    const inner = field.slice(dot + 1);
    return `${field.slice(0, dot)}: ${(LABELS[inner] ?? inner).toLowerCase()}`;
  }
  return LABELS[field] ?? field;
};

// The seven permissions in words (the same labels as the API's PERMISSION_INFO). A role's permissions are stored as "a, b".
const PERMISSION_LABELS: Record<string, string> = {
  "members.review": "Review applications",
  "dashboard.view": "View dashboards",
  "org.settings.edit": "Edit org settings",
  "events.manage": "Manage events",
  "events.checkin": "Check in attendees",
  "events.recall": "Recall events",
  "logs.view": "View activity log",
};

const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

// A stored JSON object (refund policy, early bird), or null when the text is not one.
const parsed = (value: string): Record<string, unknown> | null => {
  if (!value.startsWith("{")) return null;
  try {
    const v: unknown = JSON.parse(value);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

const earlyBirdText = (eb: Record<string, unknown>): string => {
  const prices = [
    typeof eb.memberPriceCents === "number" && `members ${formatPhp(eb.memberPriceCents)}`,
    typeof eb.nonMemberPriceCents === "number" && `others ${formatPhp(eb.nonMemberPriceCents)}`,
  ].filter(Boolean);
  const until = typeof eb.until === "string" ? `until ${formatPh(eb.until)}` : "";
  return [until, prices.join(", ")].filter(Boolean).join(": ");
};

// A value in words: nothing reads (none), true and false read Yes and No, a time reads in Philippine time, and a stored
// refund policy, early bird or visibility reads as its sentence. Anything else is shown as it is.
export const valueText = (field: string, value: LogValue): string => {
  if (value === null || value === "") return "(none)";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  const inner = field.slice(field.lastIndexOf(".") + 1);
  if (inner === "permissions") return value.split(", ").map((p) => PERMISSION_LABELS[p] ?? p).join(", ");
  if (inner === "visibility" && (value === "public" || value === "members" || value === "both")) return visibilityLabel(value);
  const obj = parsed(value);
  if (obj && inner === "refundPolicy" && (obj.type === "none" || (obj.type === "until-days-before" && typeof obj.days === "number"))) {
    return describeRefund(obj as Parameters<typeof describeRefund>[0]);
  }
  if (obj && inner === "earlyBird") return earlyBirdText(obj) || value;
  if (ISO_TIME.test(value) && !Number.isNaN(Date.parse(value))) return formatPh(value);
  return value;
};

// Ids mean nothing to a person (roleId, termId, directorId, refundedPaymentId): the sentence already names who or what.
const shown = (field: string): boolean => !/Id$/.test(field);

export type ChangeLine = { label: string; from: string; to: string };
export type DetailLine = { label: string; value: string };

export const changeLines = (changes: { field: string; from: LogValue; to: LogValue }[]): ChangeLine[] =>
  changes.filter((c) => shown(c.field)).map((c) => ({ label: fieldLabel(c.field), from: valueText(c.field, c.from), to: valueText(c.field, c.to) }));

export const detailLines = (details: Record<string, LogValue>): DetailLine[] =>
  Object.entries(details)
    .filter(([field]) => shown(field))
    .map(([field, value]) => ({ label: fieldLabel(field), value: valueText(field, value) }));

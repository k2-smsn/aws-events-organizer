import type { RefundPolicy, Visibility } from "../api/types";

// Prices are whole centavos in PHP. 0 means free.
export const formatPrice = (cents: number): string => {
  if (cents === 0) return "Free";
  const pesos = cents / 100;
  const whole = cents % 100 === 0;
  return `\u20B1${pesos.toLocaleString("en-US", { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
};

// Money in a message (a dialog, a note) reads "PHP 250.00"; prices on cards and buttons use formatPrice.
export const formatPhp = (cents: number): string => `PHP ${(cents / 100).toFixed(2)}`;

// Dates arrive as ISO UTC strings and are shown in the viewer's own time zone.
export const formatDateTime = (iso: string): string =>
  new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export const visibilityLabel = (visibility: Visibility): string => {
  if (visibility === "members") return "Members only";
  if (visibility === "both") return "Open to everyone, member prices for members";
  return "Open to everyone";
};

export const describeRefund = (policy: RefundPolicy | undefined): string => {
  if (!policy || policy.type === "none") return "No refunds";
  if (policy.days === 0) return "Refundable until the event starts";
  return `Refundable until ${policy.days} ${policy.days === 1 ? "day" : "days"} before the event`;
};

// What a ConfirmDialog says: its title, one paragraph on what will happen, and the button that does it, named after the
// action and never OK. danger gives a red button, for something that cannot be undone.
export type ConfirmText = { title: string; body: string; confirmLabel: string; danger: boolean };

// The text of any thrown value, for showing in the UI.
export const errorMessage = (err: unknown, fallback = "Something went wrong. Please try again."): string =>
  err instanceof Error && err.message ? err.message : fallback;

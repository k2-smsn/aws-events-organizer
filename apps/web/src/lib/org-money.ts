import type { MoneyLine } from "../api/types";
import { formatPhp } from "./format";

// ---- The Money tab (the org's ledger, 12k) ----
// One line per payment that arrived (in), refund that went out (out), or refund PayMongo later reported failed (reversed:
// the money stayed). Amounts are what the student was charged, before PayMongo's fee.

// Why money came in without a sale, or went back out. An unknown reason is shown as it is.
const REASONS: Record<string, string> = {
  student_cancel: "ticket cancelled",
  membership_refund: "fee refund asked",
  member_removed: "member removed",
  event_recalled: "event recalled",
  no_hold: "paid after the hold ended",
  event_not_published: "event no longer on sale",
  counters: "ticket counts did not add up",
  amount_mismatch: "paid a different amount",
  no_membership: "no membership to pay for",
};

export const reasonText = (reason: string | null): string | null => (reason === null ? null : (REASONS[reason] ?? reason));

// "+ PHP 150.00" for money that came in or stayed, "- PHP 150.00" for money that went back out.
export const amountText = (line: Pick<MoneyLine, "flow" | "amountCents">): string => `${line.flow === "out" ? "-" : "+"} ${formatPhp(line.amountCents)}`;

// What the line is about: "Open Lab ticket", "Membership fee", or "Ticket" when the event title could not be read.
export const purposeText = (line: Pick<MoneyLine, "purpose" | "eventTitle">): string =>
  line.purpose === "membership" ? "Membership fee" : line.eventTitle ? `${line.eventTitle} ticket` : "Ticket";

// The cause under the line, or null for a plain sale. Money that came in with a reason is refunded next (an out line follows).
export const causeText = (line: Pick<MoneyLine, "flow" | "reason">): string | null => {
  if (line.flow === "reversed") return "refund failed, money kept";
  const reason = reasonText(line.reason);
  if (!reason) return null;
  return line.flow === "in" ? `${reason}: refunded in full` : reason;
};

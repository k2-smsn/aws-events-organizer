import type { DeleteAccountResult } from "../api/types";
import { errorMessage, type ConfirmText } from "./format";

// ---- Deleting an account (Step 13d): DELETE /me and the admin's DELETE /users/{email} ----
// The API decides everything (services/api lib/account-deletion.ts) and words its refusals itself; these rules only say what
// will happen before, and read the answer after.

// What the student is asked before DELETE /me.
export const deleteAccountConfirm: ConfirmText = {
  title: "Delete your account?",
  body:
    "Free tickets to upcoming events are given back, other tickets are deleted (a paid ticket with no refund left keeps its spot sold), " +
    "your memberships end and your inbox is emptied. Payment records stay, under the name \"Deleted user\". You are signed out, and this cannot be undone.",
  confirmLabel: "Delete my account",
  danger: true,
};

// Why a deletion did not happen. A refusal (409) lists every reason (data.reasons) under a heading; any other error is one
// line with no heading. who = "Your" on the student's own page, "This" on the admin page.
//   Example: Dan is a demo account and still has a PHP 150.00 refund on its way -> the heading and two lines.
export const deletionProblem = (err: unknown, who: "Your" | "This"): { heading: string | null; lines: string[] } => {
  const data = err && typeof err === "object" && "data" in err ? (err as { data: unknown }).data : null;
  const reasons = data && typeof data === "object" && "reasons" in data ? (data as { reasons: unknown }).reasons : null;
  if (Array.isArray(reasons) && reasons.length > 0 && reasons.every((r) => typeof r === "string")) {
    return { heading: `${who} account can't be deleted yet:`, lines: reasons as string[] };
  }
  return { heading: null, lines: [errorMessage(err)] };
};

// What the admin is asked before DELETE /users/{email}.
export const deleteUserConfirm = (email: string): ConfirmText => ({
  title: `Delete ${email}?`,
  body:
    "Their free tickets to upcoming events are given back, their other tickets are deleted, their memberships end and their inbox is emptied. " +
    "Payment records and log entries stay, under the name \"Deleted user\". They can no longer sign in. This cannot be undone.",
  confirmLabel: "Delete user",
  danger: true,
});

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

// What the admin sees after a deletion: only the parts that happened.
//   Example: 1 hold, 1 free ticket, 2 other tickets, 2 memberships ->
//   "gio@example.com was deleted: 1 hold released, 1 free ticket given back, 2 other tickets deleted, 2 memberships ended."
export const deleteUserResultText = (email: string, r: DeleteAccountResult): string => {
  const parts = [
    r.ticketsReleased > 0 && count(r.ticketsReleased, "hold released", "holds released"),
    r.ticketsCancelled > 0 && count(r.ticketsCancelled, "free ticket given back", "free tickets given back"),
    r.ticketsDeleted > 0 && count(r.ticketsDeleted, "other ticket deleted", "other tickets deleted"),
    r.membershipsDeleted > 0 && count(r.membershipsDeleted, "membership ended", "memberships ended"),
  ].filter((p): p is string => typeof p === "string");
  return parts.length > 0 ? `${email} was deleted: ${parts.join(", ")}.` : `${email} was deleted. They had no tickets or memberships.`;
};

// The one-time line the sign-in page shows after the student deleted their own account (router state).
export const ACCOUNT_DELETED_NOTICE = "Your account was deleted.";

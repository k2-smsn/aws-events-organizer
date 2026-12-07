import type { AttendanceCounts, Holder } from "../api/types";
import { formatPh } from "./ph-time";

// ---- The attendance dashboard on the event page (Step 15) ----

// Same rule as the API (get-event-attendance): officers holding dashboard.view (the Director has every permission).
export const canSeeAttendance = (permissions: string[]): boolean => permissions.includes("dashboard.view");

// "12 of 30 claimed".
export const claimedText = (c: Pick<AttendanceCounts, "sold" | "capacity">): string => `${c.sold} of ${c.capacity} claimed`;

// "9 of 12 checked in (75%)", or "Nobody to check in yet" before the first ticket.
export const checkedInText = (c: Pick<AttendanceCounts, "sold" | "checkedIn">): string =>
  c.sold === 0 ? "Nobody to check in yet" : `${c.checkedIn} of ${c.sold} checked in (${Math.round((c.checkedIn / c.sold) * 100)}%)`;

// "2 held, waiting for payment", or null when no hold is open.
export const heldText = (c: Pick<AttendanceCounts, "held">): string | null => (c.held === 0 ? null : `${c.held} held, waiting for payment`);

// The badge on a holder's row (tones of the kit's Badge). Times in Philippine time, like every officer screen.
export const holderBadge = (h: Pick<Holder, "status" | "checkedInAt">): { label: string; tone: "success" | "warning" | "neutral" } => {
  switch (h.status) {
    case "confirmed":
      return h.checkedInAt ? { label: `Checked in ${formatPh(h.checkedInAt)}`, tone: "success" } : { label: "Not checked in", tone: "neutral" };
    case "refund_pending":
      return { label: "Refund pending", tone: "warning" };
    case "refunded":
      return { label: "Refunded", tone: "neutral" };
    default:
      return { label: "Cancelled", tone: "neutral" };
  }
};

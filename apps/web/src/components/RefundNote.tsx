import type { MyTicket } from "../api/types";
import { refundNote } from "../lib/tickets";

// The line about refunds under a confirmed paid ticket (nothing for any other ticket).
export const RefundNote = ({ ticket }: { ticket: Pick<MyTicket, "status" | "pricePaidCents" | "canCancel" | "refundableUntil"> }) => {
  const note = refundNote(ticket);
  return note ? <p className="text-sm text-slate-600">{note}</p> : null;
};

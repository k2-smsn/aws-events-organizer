type Item = Record<string, unknown>;

// Whether a student's ticket may show a QR code right now, decided from the ticket and its event.
//   ok     = yes; createdAtMs is when this purchase was made (it goes into the code)
//   refuse = no; status/error are the HTTP answer
// Only a CONFIRMED ticket of a PUBLISHED event has a code. A held ticket is not paid yet, a refund_pending ticket
// still looks paid but must never get in, and a recalled or draft event has nobody to let in. A ticket that was already
// checked in has no code any more (the screen shows "checked in" instead).
export type QrPlan = { ok: true; createdAtMs: number } | { ok: false; status: 404 | 409; error: string };

export const planTicketQr = (ticket: Item | undefined, event: Item | undefined): QrPlan => {
  if (!ticket) return { ok: false, status: 404, error: "Ticket not found" };
  if (!event) return { ok: false, status: 404, error: "Event not found" };
  if (ticket.status !== "confirmed") return { ok: false, status: 409, error: "Only a confirmed ticket has a QR code" };
  if (ticket.checkedInAt !== undefined) return { ok: false, status: 409, error: "This ticket was already used to check in" };
  if (event.status !== "published") return { ok: false, status: 409, error: "This event is not open, so its tickets have no QR code" };
  const createdAtMs = typeof ticket.createdAt === "string" ? Date.parse(ticket.createdAt) : NaN;
  if (Number.isNaN(createdAtMs)) return { ok: false, status: 409, error: "This ticket has no QR code" };
  return { ok: true, createdAtMs };
};

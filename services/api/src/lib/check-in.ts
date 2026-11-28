import { TABLE } from "./db";
import type { TransactItem } from "./ddb-types";
import { eventMetaKey, ticketKey, tierKey } from "./keys";

type Item = Record<string, unknown>;

// ---- Checking a ticket in at the door (POST /events/{eventId}/check-in) ----

// Check-in opens this many hours before the event starts and closes when it ends.
export const CHECK_IN_LEAD_HOURS = 3;
const HOUR_MS = 3_600_000;

// What a scan answers. "ok" is the success; every other word is a refusal and has its own plain message.
// The scanner screen shows the message. All the "not a real ticket" cases (no ticket, cancelled, refund pending, refunded,
// recalled or unpublished event, an old code of a re-bought ticket) share ONE answer (not_valid), so a scan never tells the
// officer anything about someone's payment.
export type CheckInRefusal = "invalid_code" | "forbidden" | "wrong_event" | "not_valid" | "outside_window" | "already_used";

export const CHECK_IN_MESSAGES: Record<CheckInRefusal, string> = {
  invalid_code: "Not a valid code",
  forbidden: "You are not allowed to check people in for this event",
  wrong_event: "This ticket is for a different event",
  not_valid: "Not a valid ticket",
  outside_window: "Check-in is not open for this event right now",
  already_used: "This ticket was already used",
};

// The decision for one scan, from the ticket and the event as they are now.
//   ok      = go ahead and write the check-in; tierId is the tier whose counter goes up
//   refuse  = answer 409 with this result and message (already_used also carries the time of the first check-in)
export type CheckInPlan =
  | { ok: true; tierId: string }
  | { ok: false; status: 409; result: "not_valid" | "outside_window" | "already_used"; error: string; checkedInAt?: string };

type Refused = Extract<CheckInPlan, { ok: false }>;
const refuse = (result: Refused["result"], error = CHECK_IN_MESSAGES[result]): Refused => ({ ok: false, status: 409, result, error });

// createdAtMs is the purchase time the CODE was made for. A re-bought ticket has a later createdAt, so an old code never
// matches the new ticket. The order of the checks matters: "not a real ticket" first, then "already used" (an used ticket
// scanned after the event ended should say used), then the time window.
export const planCheckIn = (p: { event: Item | undefined; ticket: Item | undefined; createdAtMs: number; nowMs: number }): CheckInPlan => {
  const { event, ticket } = p;
  if (!event || event.status !== "published") return refuse("not_valid");
  if (!ticket || ticket.status !== "confirmed") return refuse("not_valid");
  if (Date.parse(String(ticket.createdAt)) !== p.createdAtMs) return refuse("not_valid");
  if (typeof ticket.checkedInAt === "string") return { ...refuse("already_used"), checkedInAt: ticket.checkedInAt };

  const opensMs = Date.parse(String(event.startsAt)) - CHECK_IN_LEAD_HOURS * HOUR_MS;
  const closesMs = Date.parse(String(event.endsAt));
  if (Number.isNaN(opensMs) || Number.isNaN(closesMs)) return refuse("not_valid");
  if (p.nowMs < opensMs) return refuse("outside_window", `Check-in opens ${CHECK_IN_LEAD_HOURS} hours before the event starts`);
  if (p.nowMs > closesMs) return refuse("outside_window", "Check-in is closed: the event has ended");
  return { ok: true, tierId: ticket.tierId as string };
};

// The scan request body is {"code": "<text of the QR>"}. Anything else gives null (the handler answers invalid_code).
export const parseCheckInBody = (body: string | undefined): string | null => {
  if (!body) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return null;
  }
  const code = typeof parsed === "object" && parsed !== null ? (parsed as { code?: unknown }).code : undefined;
  return typeof code === "string" && code.length > 0 ? code : null;
};

// Positions of the three items in the check-in transaction.
export const CHECK_IN_ITEM = { ticket: 0, tier: 1, event: 2 } as const;

// The check-in transaction. All three or none:
//   0 ticket: confirmed AND not checked in yet -> record when and by whom. Two scanners at the same instant cannot both
//             pass this condition: one of the two transactions is cancelled.
//   1 tier:   checkedIn + 1 (a tier made before Step 9 has no counter yet, so it starts from 0). The tier must exist
//             (an update would otherwise create an empty tier item).
//   2 event:  ConditionCheck that the event is still published (a recall is processed a little later than it is accepted,
//             so a ticket can still read "confirmed" on a recalled event for a while). Nothing is written.
export const checkInItems = (p: { eventId: string; userId: string; tierId: string; scannerId: string; now: string }): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: ticketKey(p.eventId, p.userId),
      UpdateExpression: "SET #checkedInAt = :now, #checkedInBy = :scanner",
      ConditionExpression: "#status = :confirmed AND attribute_not_exists(#checkedInAt)",
      ExpressionAttributeNames: { "#status": "status", "#checkedInAt": "checkedInAt", "#checkedInBy": "checkedInBy" },
      ExpressionAttributeValues: { ":confirmed": "confirmed", ":now": p.now, ":scanner": p.scannerId },
    },
  },
  {
    Update: {
      TableName: TABLE,
      Key: tierKey(p.eventId, p.tierId),
      UpdateExpression: "SET #checkedIn = if_not_exists(#checkedIn, :zero) + :one",
      ConditionExpression: "attribute_exists(#pk)",
      ExpressionAttributeNames: { "#checkedIn": "checkedIn", "#pk": "PK" },
      ExpressionAttributeValues: { ":zero": 0, ":one": 1 },
    },
  },
  {
    ConditionCheck: {
      TableName: TABLE,
      Key: eventMetaKey(p.eventId),
      ConditionExpression: "#status = :published",
      ExpressionAttributeNames: { "#status": "status" },
      ExpressionAttributeValues: { ":published": "published" },
    },
  },
];

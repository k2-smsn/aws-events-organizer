import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { CHECK_IN_MESSAGES, checkInItems, parseCheckInBody, planCheckIn } from "../lib/tickets/check-in";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey, ticketKey } from "../lib/core/keys";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { verifyTicketCode, type TicketCodeParts } from "../lib/tickets/qr-code";
import { getSecret } from "../lib/core/secrets";

// A transaction that fails only because another one touches the same ticket at that instant (a second scanner) is
// read and decided again: the next round says "already used" if the other scan won.
const MAX_ATTEMPTS = 8;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// POST /events/{eventId}/check-in with a code: an officer scans a ticket's QR code. eventId is the event the officer picked
// on the scan screen. Needs events.checkin or events.manage in the event's org. The Director has both, the admin group none.
// Answers: 200 ok with checkedInAt. 400 invalid_code when the text or signature is not a code of this system. 403 when the
// scanner may not check in for this org. 404 when there is no such event. 409 wrong_event, not_valid, outside_window, or
// already_used with checkedInAt.
// Order: who is asking, before anything about the ticket is read, then the code, then the ticket, then ONE transaction of
// ticket, tier counter and event check, so two scanners can never both succeed.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const eventId = event.pathParameters?.eventId;
  if (!eventId) return json(400, { error: "eventId is required" });

  const readEvent = async () => (await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }))).Item;
  const firstLook = await readEvent();
  if (!firstLook) return json(404, { error: "Event not found" });

  // The scanner must belong to the TICKET'S OWN org: the org comes from the event item, never from the request.
  // Allowed while the org is inactive, so an event already running still works at the door.
  const access = await requireOrgAccess(firstLook.orgId as string, userId, ["events.checkin", "events.manage"], { whileInactive: true });
  if (!access.ok) return json(403, { result: "forbidden", error: CHECK_IN_MESSAGES.forbidden });

  const code = parseCheckInBody(event.body);
  if (code === null) return json(400, { result: "invalid_code", error: CHECK_IN_MESSAGES.invalid_code });

  let parts: TicketCodeParts | null;
  try {
    parts = verifyTicketCode(await getSecret(process.env.QR_KEY_PARAM as string), code);
  } catch (err) {
    console.error("could not read the QR signing key", err);
    return json(500, { error: "Check-in is not available right now" });
  }
  if (parts === null) return json(400, { result: "invalid_code", error: CHECK_IN_MESSAGES.invalid_code });
  if (parts.eventId !== eventId) return json(409, { result: "wrong_event", error: CHECK_IN_MESSAGES.wrong_event });

  for (let attempt = 1; ; attempt++) {
    // Consistent reads, because the decision depends on the current state of the ticket and the event. The first round reuses
    // the event read above. A later round, after a cancelled transaction, reads it again, because a recall may have landed.
    const [ticketRes, ev] = await Promise.all([
      ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, parts.userId), ConsistentRead: true })),
      attempt === 1 ? firstLook : readEvent(),
    ]);
    const nowMs = Date.now();
    const plan = planCheckIn({ event: ev, ticket: ticketRes.Item, createdAtMs: parts.createdAtMs, nowMs });
    if (!plan.ok) {
      return json(plan.status, { result: plan.result, error: plan.error, ...(plan.checkedInAt !== undefined && { checkedInAt: plan.checkedInAt }) });
    }

    const now = new Date(nowMs).toISOString();
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: checkInItems({ eventId, userId: parts.userId, tierId: plan.tierId, scannerId: userId, now }) }));
      return json(200, { result: "ok", checkedInAt: now });
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      // The ticket or event changed (another scan, a recall), or a conflict: the next round reads again and explains it.
    }

    if (attempt >= MAX_ATTEMPTS) return json(503, { error: "Please try again." });
    await sleep(20 * attempt + Math.random() * 40);
  }
};

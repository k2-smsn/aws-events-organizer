import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey, ticketKey } from "../lib/core/keys";
import { signTicketCode } from "../lib/tickets/qr-code";
import { getSecret } from "../lib/core/secrets";
import { planTicketQr } from "../lib/tickets/ticket-qr";

// GET /events/{eventId}/tickets/qr: the QR code of the CALLER'S OWN ticket for this event. A student has one ticket per
// event, so no ticket id is needed and nobody can ask for another student's code. The code is signed here, with a key that
// never leaves the server, and the browser only draws it. Only a confirmed ticket of a published event gets one, see planTicketQr.
// Answers: 200 with the code. 404 with no ticket or no event. 409 when the ticket or event is not in a state that has a
// code. 500 when the key is unavailable.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const eventId = event.pathParameters?.eventId;
  if (!eventId) return json(400, { error: "eventId is required" });

  // Consistent reads: a ticket confirmed a moment ago must show, a ticket cancelled a moment ago must not.
  const [ticketRes, eventRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, userId), ConsistentRead: true })),
    ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true })),
  ]);
  const plan = planTicketQr(ticketRes.Item, eventRes.Item);
  if (!plan.ok) return json(plan.status, { error: plan.error });

  try {
    const key = await getSecret(process.env.QR_KEY_PARAM as string);
    return json(200, { code: signTicketCode(key, { eventId, userId, createdAtMs: plan.createdAtMs }) });
  } catch (err) {
    console.error("could not sign the QR code", err);
    return json(500, { error: "QR codes are not available right now" });
  }
};

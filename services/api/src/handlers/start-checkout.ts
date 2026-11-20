import { randomUUID } from "node:crypto";
import { GetCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, isConditionFailed, isTransactionCanceled, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { eventMetaKey, paymentKey, ticketKey } from "../lib/keys";
import { planCheckout, returnOrigin, returnUrls } from "../lib/payment-rules";
import { sessionSavedUpdate, startPaymentItems } from "../lib/payment-items";
import { createCheckoutSession } from "../lib/paymongo-api";
import { getSecret } from "../lib/secrets";

type Item = Record<string, unknown>;
const MAX_ATTEMPTS = 4;

// Consistent reads: whether this student may pay depends on the CURRENT state of the hold and the event.
const loadState = async (eventId: string, userId: string) => {
  const [ticketRes, eventRes] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, userId), ConsistentRead: true })),
    ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true })),
  ]);
  const ticket = ticketRes.Item;
  const linked = ticket?.paymentId as string | undefined;
  const payment = linked ? (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(linked), ConsistentRead: true }))).Item : undefined;
  return { ticket, event: eventRes.Item, payment };
};

// Either an answer to send right away, or a payment (new or resumed) that still needs a PayMongo page.
type Prepared = { response: ReturnType<typeof json> } | { paymentId: string; ticket: Item; event: Item };

// Finds or creates the payment of the caller's hold (see planCheckout for the four cases). The payment and the link from
// the ticket are written together, so a double click can never make two payments.
const preparePayment = async (eventId: string, userId: string): Promise<Prepared> => {
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const now = new Date().toISOString();
    const { ticket, event, payment } = await loadState(eventId, userId);
    const plan = planCheckout(ticket, event, payment, now);
    if (plan.action === "refuse") return { response: json(plan.status, { error: plan.error }) };
    // Any other plan means planCheckout saw both a ticket and an event.
    const held = ticket as Item;
    const eventItem = event as Item;
    if (plan.action === "reuse") return { response: json(200, { checkoutUrl: plan.checkoutUrl, holdExpiresAt: held.holdExpiresAt }) };
    if (plan.action === "resume") return { paymentId: plan.paymentId, ticket: held, event: eventItem };

    const paymentId = randomUUID();
    try {
      await ddb.send(
        new TransactWriteCommand({
          TransactItems: startPaymentItems({
            paymentId,
            eventId,
            orgId: held.orgId as string,
            userId,
            tierId: held.tierId as string,
            amountCents: held.pricePaidCents as number,
            holdExpiresAt: held.holdExpiresAt as string,
            now,
          }),
        })
      );
      return { paymentId, ticket: held, event: eventItem };
    } catch (err) {
      // The ticket changed (a double click linked a payment first, or the hold ended): read again and decide again.
      if (!isTransactionCanceled(err)) throw err;
    }
  }
  return { response: json(503, { error: "Please try again." }) };
};

// POST /events/{eventId}/tickets/checkout: the caller pays for THEIR OWN held ticket. Answers { checkoutUrl, holdExpiresAt }:
// the browser then goes to PayMongo's hosted page. The amount is the one fixed in the hold (never taken from the client).
// Calling it again for the same hold returns the same page (one payment per hold). Money is only ever confirmed by the
// signed webhook (paymongo-webhook.ts), never by this call or by the student coming back to the site.
export const handler = async (event: ApiEvent) => {
  const { userId } = getCaller(event);
  const eventId = event.pathParameters?.eventId;
  if (!eventId) return json(400, { error: "eventId is required" });

  const prepared = await preparePayment(eventId, userId);
  if ("response" in prepared) return prepared.response;
  const { paymentId, ticket, event: eventItem } = prepared;

  const tierName = ((eventItem.tierSummary ?? []) as { tierId: string; name: string }[]).find((t) => t.tierId === ticket.tierId)?.name ?? "Ticket";
  const origin = returnOrigin(event.headers?.origin, process.env.WEB_URL as string);
  const { successUrl, cancelUrl } = returnUrls(origin, eventId);

  try {
    const secretKey = await getSecret(process.env.PAYMONGO_SECRET_KEY_PARAM as string);
    const session = await createCheckoutSession(secretKey, {
      eventTitle: eventItem.title as string,
      tierName,
      amountCents: ticket.pricePaidCents as number,
      paymentId,
      eventId,
      userId,
      tierId: ticket.tierId as string,
      successUrl,
      cancelUrl,
    });
    try {
      const now = new Date().toISOString();
      await ddb.send(new UpdateCommand(sessionSavedUpdate({ paymentId, sessionId: session.sessionId, checkoutUrl: session.checkoutUrl, now })));
    } catch (err) {
      // The student can still pay on the page. The webhook settles it by reference_number alone.
      if (!isConditionFailed(err)) console.error("could not save the checkout page", err);
    }
    return json(200, { checkoutUrl: session.checkoutUrl, holdExpiresAt: ticket.holdExpiresAt });
  } catch (err) {
    // Never echo PayMongo's answer to the browser. The payment stays pending, so the next click tries again ("resume").
    console.error("checkout failed", err instanceof Error ? err.message : err);
    return json(502, { error: "Could not start the payment. Please try again in a moment." });
  }
};

import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { CHECKOUT_UNAVAILABLE, openCheckoutPage } from "../lib/payments/checkout-session";
import { prepareCheckout } from "../lib/payments/checkout-prepare";
import { ddb, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey, paymentKey, ticketKey } from "../lib/core/keys";
import { planCheckout, returnOrigin, returnUrls } from "../lib/payments/payment-rules";
import { startPaymentItems } from "../lib/payments/payment-items";

type Item = Record<string, unknown>;

// POST /events/{eventId}/tickets/checkout: the caller pays for THEIR OWN held ticket. Answers checkoutUrl and holdExpiresAt,
// and the browser then goes to PayMongo's hosted page. The amount is the one fixed in the hold, never taken from the client.
// Calling it again for the same hold returns the same page, one payment per hold. Money is only ever confirmed by the
// signed webhook, see paymongo-webhook.ts, never by this call or by the student coming back to the site.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const eventId = event.pathParameters?.eventId;
  if (!eventId) return json(400, { error: "eventId is required" });

  // Consistent reads: whether this student may pay depends on the CURRENT state of the hold and the event.
  const load = async () => {
    const [ticketRes, eventRes] = await Promise.all([
      ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, userId), ConsistentRead: true })),
      ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true })),
    ]);
    const linked = ticketRes.Item?.paymentId as string | undefined;
    const payment = linked ? (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(linked), ConsistentRead: true }))).Item : undefined;
    return { ticket: ticketRes.Item, event: eventRes.Item, payment };
  };

  const prepared = await prepareCheckout({
    load,
    plan: (s, now) => planCheckout(s.ticket, s.event, s.payment, now),
    reuseResponse: (s, checkoutUrl) => json(200, { checkoutUrl, holdExpiresAt: s.ticket?.holdExpiresAt }),
    // Reached only when planCheckout saw both a ticket and an event.
    startItems: (s, paymentId, now) => {
      const held = s.ticket as Item;
      return startPaymentItems({
        paymentId,
        eventId,
        orgId: held.orgId as string,
        userId,
        tierId: held.tierId as string,
        amountCents: held.pricePaidCents as number,
        holdExpiresAt: held.holdExpiresAt as string,
        now,
      });
    },
    limit: { userId, scope: { kind: "event", eventId } },
  });
  if ("response" in prepared) return prepared.response;

  const { paymentId, state } = prepared;
  const held = state.ticket as Item;
  const eventItem = state.event as Item;
  const tierName = ((eventItem.tierSummary ?? []) as { tierId: string; name: string }[]).find((t) => t.tierId === held.tierId)?.name ?? "Ticket";
  const origin = returnOrigin(event.headers?.origin, process.env.WEB_URL as string);
  const { successUrl, cancelUrl } = returnUrls(origin, `/events/${encodeURIComponent(eventId)}`);

  const checkoutUrl = await openCheckoutPage(paymentId, {
    itemName: `${eventItem.title as string} - ${tierName}`,
    amountCents: held.pricePaidCents as number,
    paymentId,
    metadata: { eventId, userId, tierId: held.tierId as string },
    successUrl,
    cancelUrl,
  });
  return checkoutUrl ? json(200, { checkoutUrl, holdExpiresAt: held.holdExpiresAt }) : json(502, { error: CHECKOUT_UNAVAILABLE });
};

import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { json } from "../lib/http";
import { processPaidEvent, processRefundEvent } from "../lib/payment-webhook";
import { describeShape, parsePaidEvent, parseRefundEvent, peekEventNames } from "../lib/paymongo-events";
import { verifyWebhookSignature, type SignatureMode } from "../lib/paymongo-signature";
import { getSecret } from "../lib/secrets";

// POST /webhooks/paymongo: PayMongo tells us a payment happened. This route has NO Cognito login (PayMongo has none), so
// the signature check is the only door: anything that does not carry a valid Paymongo-Signature is refused (400) before
// its body is even parsed. This is the ONLY place that turns money into a ticket.
//   valid + not a "paid" event we care about -> 200 (acknowledged, ignored)
//   valid "paid" event                        -> processed; 200 for every normal outcome, 500 on a transient failure so
//                                                PayMongo retries (processing is idempotent)
// Nothing from the body (names, e-mails, card data) is logged; only our own ids.
export const handler = async (event: APIGatewayProxyEventV2) => {
  const raw = event.body ?? "";
  const rawBody = event.isBase64Encoded ? Buffer.from(raw, "base64").toString("utf8") : raw;
  const mode: SignatureMode = process.env.PAYMONGO_MODE === "live" ? "live" : "test";

  let secret: string;
  try {
    secret = await getSecret(process.env.PAYMONGO_WEBHOOK_SECRET_PARAM as string);
  } catch (err) {
    console.error("webhook secret unavailable", err instanceof Error ? err.message : err);
    return json(500, { error: "Webhook is not configured" });
  }

  // API Gateway lower-cases header names.
  if (!verifyWebhookSignature({ header: event.headers?.["paymongo-signature"], rawBody, secret, mode })) {
    console.warn("webhook refused: missing or invalid signature");
    return json(400, { error: "Invalid signature" });
  }

  let body: unknown;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json(400, { error: "Body must be JSON" });
  }

  const paid = parsePaidEvent(body);
  if (!paid) {
    // PayMongo's later refund status changes (the dashboard webhook must be subscribed to a refund event). The event name is
    // not checked, only that it carries a refund: 200 whatever happens to the lookup, 500 so PayMongo retries on a real failure.
    const refund = parseRefundEvent(body);
    if (refund) {
      try {
        const outcome = await processRefundEvent(refund, new Date().toISOString());
        console.log("refund webhook", refund.refundId ?? "-", refund.status, outcome);
        return json(200, { received: true, handled: true, outcome });
      } catch (err) {
        console.error("refund webhook failed", err instanceof Error ? err.message : err);
        return json(500, { error: "Please retry" });
      }
    }
    // Acknowledged (PayMongo must not retry it), but leave a trace of what it was: event name(s) and the outline of the body.
    console.log("webhook ignored", peekEventNames(body), describeShape(body).slice(0, 1500));
    return json(200, { received: true, handled: false });
  }

  try {
    const result = await processPaidEvent(paid, new Date().toISOString());
    const reason = "reason" in result ? result.reason : "";
    const ids = `${paid.paymongoPaymentId ? "pay-id-found" : "pay-id-MISSING"} ${paid.amountCents === null ? "amount-MISSING" : "amount-found"}`;
    console.log("paid webhook", paid.paymentRef, result.outcome, reason, ids);
    // The refund needs the pay_ id. If the event had none, leave the outline of its body (keys and types only) to see why.
    if (!paid.paymongoPaymentId) console.log("paid event without a pay_ id, outline:", describeShape(body).slice(0, 1500));
    return json(200, { received: true, handled: true, outcome: result.outcome, ...("reason" in result && { reason: result.reason }) });
  } catch (err) {
    console.error("paid webhook failed", paid.paymentRef, err instanceof Error ? err.message : err);
    return json(500, { error: "Please retry" });
  }
};

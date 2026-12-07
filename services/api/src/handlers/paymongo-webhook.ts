import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { json } from "../lib/core/http";
import { processPaidEvent, processRefundEvent } from "../lib/payments/payment-webhook";
import { describeShape, parsePaidEvent, parseRefundEvent, peekEventNames } from "../lib/payments/paymongo-events";
import { verifyWebhookSignature, type SignatureMode } from "../lib/payments/paymongo-signature";
import { getSecret } from "../lib/core/secrets";

// POST /webhooks/paymongo: PayMongo reports a payment. This route has NO Cognito login, because PayMongo has none, so the
// signature check is the only door. Anything without a valid Paymongo-Signature is refused with 400 before its body is
// even parsed. This is the ONLY place that turns money into a ticket.
// A valid event that is not a paid event of interest gets 200, acknowledged and ignored.
// A valid paid event is processed. Every normal outcome gets 200, and a transient failure gets 500 so PayMongo retries.
// Processing is idempotent.
// Nothing from the body is logged, no names, emails or card data. Only this system's own ids.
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
    // PayMongo's later refund status changes. The dashboard webhook must be subscribed to a refund event. The event name is not
    // checked, only that it carries a refund. 200 whatever the lookup finds, 500 so PayMongo retries on a real failure.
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
    // The real paid event has neither (see PaidEvent): the refund worker looks the payment id up when a refund is due.
    const ids = `${paid.paymongoPaymentId ? "pay-id-found" : "pay-id-absent"} ${paid.amountCents === null ? "amount-absent" : "amount-found"}`;
    console.log("paid webhook", paid.paymentRef, result.outcome, reason, ids);
    return json(200, { received: true, handled: true, outcome: result.outcome, ...("reason" in result && { reason: result.reason }) });
  } catch (err) {
    console.error("paid webhook failed", paid.paymentRef, err instanceof Error ? err.message : err);
    return json(500, { error: "Please retry" });
  }
};

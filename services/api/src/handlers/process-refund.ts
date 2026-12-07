import { processRefund } from "../lib/payments/refund-run";
import { parseRefundMessage } from "../lib/payments/refund-queue";
import { getSecret } from "../lib/core/secrets";

type SqsRecord = { messageId: string; body?: string };

// Triggered by the refund queue (SQS event source mapping, one message at a time; no API route). Each message names ONE
// payment to refund in full. A failed try is NOT reported to SQS: processRefund leaves the payment claimed and the 2-minute
// sweeper queues it again later (12h). Only an error processRefund could not even record (DynamoDB, the secret) is reported
// by the message id: SQS makes it visible again and, after the 5th receive, moves it to the dead-letter queue, where a
// person looks at it (C:\webDev\check-refunds.ps1). processRefund is safe to repeat, so a message delivered twice does no harm.
export const handler = async (event: { Records?: SqsRecord[] }) => {
  const batchItemFailures: { itemIdentifier: string }[] = [];

  for (const record of event.Records ?? []) {
    const paymentId = parseRefundMessage(record.body);
    if (!paymentId) {
      console.error("refund message without a paymentId, dropped", record.messageId);
      continue; // retrying cannot fix a malformed message
    }
    try {
      const secretKey = await getSecret(process.env.PAYMONGO_SECRET_KEY_PARAM as string);
      const outcome = await processRefund(paymentId, secretKey, new Date().toISOString());
      console.log("refund", paymentId, outcome);
    } catch (err) {
      console.error("refund attempt failed", paymentId, err instanceof Error ? err.message : err);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
};

import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, isConditionFailed } from "../lib/db";
import { enqueueRefunds } from "../lib/refund-queue";
import { needsRefundQuery, QUEUE_RETRY_MS, queuedUpdate } from "../lib/refund-items";

// Runs every 2 minutes (EventBridge Scheduler; no API route). The safety net of the refund pipeline: it puts every payment
// that is waiting for a refund on the refund queue, so a refund is never lost because a message could not be sent when the
// payment was flagged (a recalled event, an orphan payment, a student's cancel whose fast-path send failed).
// A payment is queued at most once per QUEUE_RETRY_MS (queuedAt); the worker then takes it out of the list by claiming it.
export const handler = async () => {
  const queueUrl = process.env.REFUND_QUEUE_URL as string;
  const page = await ddb.send(new QueryCommand(needsRefundQuery()));
  const now = new Date();
  const toQueue: string[] = [];

  for (const item of page.Items ?? []) {
    const paymentId = item.paymentId as string;
    try {
      await ddb.send(new UpdateCommand(queuedUpdate({ paymentId, now: now.toISOString(), retryBefore: new Date(now.getTime() - QUEUE_RETRY_MS).toISOString() })));
      toQueue.push(paymentId);
    } catch (err) {
      if (!isConditionFailed(err)) throw err; // queued recently, or the worker already took it
    }
  }

  const rejected = toQueue.length > 0 ? await enqueueRefunds(queueUrl, toQueue) : [];
  if (rejected.length > 0) console.error("refund queue rejected", rejected); // queuedAt blocks a retry for 10 minutes: acceptable
  console.log(JSON.stringify({ waiting: (page.Items ?? []).length, queued: toQueue.length - rejected.length, rejected: rejected.length }));
};

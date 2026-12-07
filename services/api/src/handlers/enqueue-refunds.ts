import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, isConditionFailed } from "../lib/core/db";
import { enqueueRefunds } from "../lib/payments/refund-queue";
import type { UpdateInput } from "../lib/core/ddb-types";
import { needsRefundQuery, QUEUE_RETRY_MS, queuedUpdate, requeueClaimUpdate, RETRY_CLAIM_MS, staleClaimsQuery } from "../lib/payments/refund-items";

// Runs every 2 minutes from EventBridge Scheduler, with no API route. The safety net of the refund pipeline: it puts every
// payment that waits for a refund on the refund queue, so a refund is never lost because a message could not be sent when
// the payment was flagged, for a recalled event, an orphan payment, or a student's cancel whose fast send failed.
// A payment is queued at most once per QUEUE_RETRY_MS, kept in queuedAt. The worker then moves it to the refunding list by
// claiming it. It is also the retry clock of the worker: a claim older than RETRY_CLAIM_MS, a try that failed or a worker
// that died, is queued again, until the worker's last try marks the refund failed.
export const handler = async () => {
  const queueUrl = process.env.REFUND_QUEUE_URL as string;
  const now = new Date();
  const at = now.toISOString();
  const retryBefore = new Date(now.getTime() - QUEUE_RETRY_MS).toISOString();
  const staleBefore = new Date(now.getTime() - RETRY_CLAIM_MS).toISOString();
  const [waiting, stale] = await Promise.all([ddb.send(new QueryCommand(needsRefundQuery())), ddb.send(new QueryCommand(staleClaimsQuery(staleBefore)))]);
  const toQueue: string[] = [];

  // Marks the payment as queued now, or skips it (queued recently, or the worker took it or settled it meanwhile).
  const mark = async (paymentId: string, update: UpdateInput) => {
    try {
      await ddb.send(new UpdateCommand(update));
      toQueue.push(paymentId);
    } catch (err) {
      if (!isConditionFailed(err)) throw err;
    }
  };
  for (const item of waiting.Items ?? []) await mark(item.paymentId as string, queuedUpdate({ paymentId: item.paymentId as string, now: at, retryBefore }));
  for (const item of stale.Items ?? []) await mark(item.paymentId as string, requeueClaimUpdate({ paymentId: item.paymentId as string, now: at, staleBefore, retryBefore }));

  const rejected = toQueue.length > 0 ? await enqueueRefunds(queueUrl, toQueue) : [];
  if (rejected.length > 0) console.error("refund queue rejected", rejected); // queuedAt blocks a retry for 10 minutes: acceptable
  console.log(
    JSON.stringify({ waiting: (waiting.Items ?? []).length, stale: (stale.Items ?? []).length, queued: toQueue.length - rejected.length, rejected: rejected.length })
  );
};

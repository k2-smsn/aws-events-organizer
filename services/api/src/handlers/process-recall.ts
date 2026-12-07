import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, isConditionFailed } from "../lib/core/db";
import { parseRecallJob, jobDoneUpdate, type RecallRecord } from "../lib/events/recall-rules";
import { processRecall } from "../lib/events/recall-run";

// Triggered by the table's DynamoDB stream through an event source mapping (no API route): the insertion of a recall job
// item (RECALL#<eventId> / JOB, written by recall-event in the same transaction as the recall) starts the processing of
// that event's tickets. The mapping already filters for it; this handler checks again.
//   unpaid holds are released, free tickets are cancelled, paid tickets are marked refund_pending
// (the refunds themselves and the notifications come in later steps). Safe to run again: it only does what is left.
// It only edits the job item, never creates it: a created item would be a new stream INSERT and start the processor again.
// A failed run is reported by sequence number and Lambda retries it; the job item says "pending" until a run finishes.
export const handler = async (event: { Records?: RecallRecord[] }) => {
  const batchItemFailures: { itemIdentifier: string }[] = [];

  for (const record of event.Records ?? []) {
    const job = parseRecallJob(record);
    if (!job) continue; // not a recall job insertion

    try {
      const now = new Date().toISOString();
      const counts = await processRecall(job.eventId, now);
      try {
        await ddb.send(new UpdateCommand(jobDoneUpdate({ eventId: job.eventId, counts, now: new Date().toISOString() })));
      } catch (err) {
        // The job item is gone (it expired after 30 days, or the run was started by hand). The tickets are dealt with;
        // there is nothing to record the result on, and we must not create the item (see jobDoneUpdate).
        if (!isConditionFailed(err)) throw err;
        console.warn("recall job item not found, result not recorded", job.eventId);
      }
      console.log(JSON.stringify({ recall: job.eventId, ...counts }));
    } catch (err) {
      console.error("recall processing failed", job.eventId, err);
      const itemIdentifier = record.dynamodb?.SequenceNumber;
      if (!itemIdentifier) throw err; // cannot report one record: fail the whole batch instead
      batchItemFailures.push({ itemIdentifier });
    }
  }

  return { batchItemFailures };
};
import { releaseExpiredByTtl } from "../lib/tickets/ttl-release";
import { parseExpiredHold, type StreamRecord } from "../lib/tickets/ttl-hold";

// Triggered by the table's DynamoDB stream through an event source mapping, with no API route. The mapping already filters
// for TTL deletions of held tickets. This handler checks again and gives each deleted hold's place back, taken minus 1.
// It is the BACKSTOP. Holds are normally released lazily by the next buyer in claim-ticket, and this catches the ones nobody
// ran into.
//
// Partial batch response: records that fail are reported by sequence number and only those are retried. Lambda restarts
// from the earliest failed one, so records after it may be seen again, and the guard item makes that harmless.
export const handler = async (event: { Records?: StreamRecord[] }) => {
  const batchItemFailures: { itemIdentifier: string }[] = [];
  const nowSeconds = Math.floor(Date.now() / 1000);

  for (const record of event.Records ?? []) {
    const hold = parseExpiredHold(record);
    if (!hold) continue; // not a TTL deletion of a held ticket

    try {
      const outcome = await releaseExpiredByTtl(hold, nowSeconds);
      console.log(JSON.stringify({ outcome, ...hold }));
    } catch (err) {
      console.error("release failed", JSON.stringify(hold), err);
      const itemIdentifier = record.dynamodb?.SequenceNumber;
      if (!itemIdentifier) throw err; // cannot report one record: fail the whole batch instead
      batchItemFailures.push({ itemIdentifier });
    }
  }

  return { batchItemFailures };
};
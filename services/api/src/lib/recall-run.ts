import { GetCommand, QueryCommand, TransactWriteCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isConditionFailed, isTransactionCanceled, TABLE } from "./db";
import { releaseHold } from "./hold-release";
import { ticketKey } from "./keys";
import { emptyCounts, planRecallTicket, RECALL_CANCEL_ITEM, recallCancelItems, refundPendingUpdate, ticketsQuery, type RecallCounts } from "./recall-rules";

// A ticket that keeps changing under us (a payment confirming, another run) is re-read and decided again, this many times.
const MAX_ROUNDS = 6;

// Handles ONE ticket of a recalled event. Every change is conditional on the ticket's current status, so this is safe to
// repeat: a ticket that is already dealt with is skipped, and one that changed since we read it is read again.
const processTicket = async (eventId: string, first: Record<string, unknown>, now: string, counts: RecallCounts): Promise<void> => {
  const userId = first.userId as string;
  let ticket: Record<string, unknown> | undefined = first;

  for (let round = 0; round < MAX_ROUNDS && ticket; round++) {
    const action = planRecallTicket(ticket);
    if (action === "skip") {
      counts.skipped++;
      return;
    }

    if (action === "release") {
      const outcome = await releaseHold(eventId, { userId, tierId: ticket.tierId as string, holdExpiresAt: ticket.holdExpiresAt as string });
      if (outcome === "released") {
        counts.released++;
        return;
      }
      // "gone" (confirmed, cancelled or deleted meanwhile) or "conflict": read again and decide again.
    } else if (action === "cancel") {
      try {
        await ddb.send(new TransactWriteCommand({ TransactItems: recallCancelItems({ eventId, userId, tierId: ticket.tierId as string, now }) }));
        counts.cancelled++;
        return;
      } catch (err) {
        if (!isTransactionCanceled(err)) throw err;
        const codes = cancellationCodes(err);
        if (codes[RECALL_CANCEL_ITEM.tier] === "ConditionalCheckFailed" && codes[RECALL_CANCEL_ITEM.ticket] !== "ConditionalCheckFailed") {
          // taken or sold would go below 1: the counters were already wrong. Retrying cannot fix that: record it and go on.
          console.error("recall: tier counters inconsistent, ticket left as it is", eventId, userId);
          counts.failed++;
          return;
        }
      }
    } else {
      try {
        await ddb.send(new UpdateCommand(refundPendingUpdate({ eventId, userId, now })));
        counts.refundPending++;
        return;
      } catch (err) {
        if (!isConditionFailed(err)) throw err;
      }
    }

    ticket = (await ddb.send(new GetCommand({ TableName: TABLE, Key: ticketKey(eventId, userId), ConsistentRead: true }))).Item;
    if (!ticket) {
      counts.skipped++; // deleted meanwhile (for example by the TTL backstop): nothing left to do
      return;
    }
  }
  console.error("recall: ticket still changing after several rounds", eventId, userId);
  counts.failed++;
};

// Processes every ticket of a recalled event: holds released, free tickets cancelled, paid tickets marked refund_pending.
// Tickets are read page by page (consistently) and handled one after another. Returns what it did.
export const processRecall = async (eventId: string, now: string): Promise<RecallCounts> => {
  const counts = emptyCounts();
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(ticketsQuery(eventId, startKey)));
    for (const ticket of page.Items ?? []) await processTicket(eventId, ticket, now, counts);
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return counts;
};
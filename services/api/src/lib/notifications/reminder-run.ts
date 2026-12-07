import { QueryCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isTransactionCanceled } from "../core/db";
import { TICKET_PREFIX } from "../core/keys";
import { REMINDER_ITEM, reminderItems, ticketsToRemindQuery, upcomingEventsQuery } from "./reminder-items";

// One run does at most this many reminders (and refusals). Anything left is picked up by the next hourly run, because a
// reminded ticket is skipped.
export const MAX_TICKETS_PER_RUN = 200;
const TICKET_PAGE = 100;

export type ReminderCounts = {
  events: number; // events starting in the window
  tickets: number; // tickets tried
  reminded: number; // notes written
  skipped: number; // refused by the condition: cancelled, used or reminded since the query
  failed: number; // any other error (logged; the next run tries again)
  capped: boolean; // true when the run stopped at MAX_TICKETS_PER_RUN
};

// Reminds every confirmed, unused, not yet reminded ticket of the events that start in the next 24 hours. Safe to run twice at
// once and to run again: the transaction of each ticket is conditional (see reminderItems).
export const runReminders = async (now: string): Promise<ReminderCounts> => {
  const counts: ReminderCounts = { events: 0, tickets: 0, reminded: 0, skipped: 0, failed: 0, capped: false };

  let eventKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(upcomingEventsQuery(now, eventKey)));
    eventKey = page.LastEvaluatedKey;
    for (const event of page.Items ?? []) {
      counts.events++;
      await remindEvent(event, now, counts);
      if (counts.capped) return counts;
    }
  } while (eventKey);

  return counts;
};

const remindEvent = async (event: Record<string, unknown>, now: string, counts: ReminderCounts): Promise<void> => {
  const eventId = event.eventId as string;
  let ticketKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(ticketsToRemindQuery(eventId, TICKET_PAGE, ticketKey)));
    ticketKey = page.LastEvaluatedKey;
    for (const ticket of page.Items ?? []) {
      if (counts.tickets >= MAX_TICKETS_PER_RUN) {
        counts.capped = true;
        return;
      }
      counts.tickets++;
      const userId = (ticket.SK as string).slice(TICKET_PREFIX.length);
      try {
        await ddb.send(
          new TransactWriteCommand({
            TransactItems: reminderItems({ eventId, userId, startsAt: event.startsAt as string, now, ...(typeof event.title === "string" && { eventTitle: event.title }) }),
          })
        );
        counts.reminded++;
      } catch (err) {
        if (isTransactionCanceled(err) && cancellationCodes(err)[REMINDER_ITEM.ticket] === "ConditionalCheckFailed") {
          counts.skipped++;
        } else {
          counts.failed++; // one bad ticket must not stop the others
          console.error("reminder failed", eventId, userId, err);
        }
      }
    }
  } while (ticketKey);
};

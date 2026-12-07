import { runReminders } from "../lib/notifications/reminder-run";

// Runs every hour (EventBridge Scheduler). Writes an "event reminder" note into the inbox of every student with a confirmed
// ticket for an event that starts within the next 24 hours, once per ticket. The counts are logged, and returned so a test can
// call the Lambda directly (aws lambda invoke) instead of waiting for the hour.
export const handler = async () => {
  const counts = await runReminders(new Date().toISOString());
  console.log("event reminders", JSON.stringify(counts));
  return counts;
};

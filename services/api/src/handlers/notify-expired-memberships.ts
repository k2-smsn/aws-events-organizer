import { runMembershipExpiry } from "../lib/membership-expiry-run";

// Runs every hour (EventBridge Scheduler). Writes a "membership expired" note into the inbox of every member whose PAID term
// has ended, once per term. The counts are logged, and returned so a test can call the Lambda directly (aws lambda invoke)
// instead of waiting for the hour.
export const handler = async () => {
  const counts = await runMembershipExpiry(new Date().toISOString());
  console.log("membership expiry", JSON.stringify(counts));
  return counts;
};

import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { aws, deleteCognitoUser, ensureAuthDir, stackOutputs, ZOE_FILE } from "./stack";

// Runs once before every test run.
// It refuses to start near a demo reset, at 00:00 and 12:00 Philippine time, which is 16:00 and 04:00 UTC. The reset wipes
// the table and deletes every user who is not a demo account, so a run across it fails in confusing ways.
// It makes the throwaway student Zoe, who does every test that changes data, so visitors using the demo accounts at the
// same time never get in the way. Her email is new each run, and her password is random and only kept in the git ignored
// auth folder. The last test deletes her through the app, and global-teardown deletes her in Cognito if that test did not
// get there.

const RESET_MINUTES_UTC = [4 * 60, 16 * 60];
const KEEP_AWAY_MINUTES = 10;

const minutesFromReset = (now: Date): number => {
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  return Math.min(...RESET_MINUTES_UTC.map((r) => Math.min(Math.abs(minute - r), 24 * 60 - Math.abs(minute - r))));
};

export default function globalSetup() {
  if (minutesFromReset(new Date()) < KEEP_AWAY_MINUTES) {
    throw new Error("The demo resets at 04:00 and 16:00 UTC (12:00 and 00:00 in the Philippines). Run the tests more than 10 minutes away from a reset.");
  }

  const { userPoolId } = stackOutputs();
  const email = `e2e-zoe-${Date.now()}@example.com`;
  const password = `Zoe-${randomBytes(12).toString("base64url")}-Aa1`;
  aws(["cognito-idp", "admin-create-user", "--user-pool-id", userPoolId, "--username", email, "--user-attributes", `Name=email,Value=${email}`, "Name=email_verified,Value=true", "--message-action", "SUPPRESS"]);
  try {
    aws(["cognito-idp", "admin-set-user-password", "--user-pool-id", userPoolId, "--username", email, "--password", password, "--permanent"]);
    aws(["cognito-idp", "admin-add-user-to-group", "--user-pool-id", userPoolId, "--username", email, "--group-name", "student"]);
  } catch (err) {
    // Playwright skips global-teardown when global-setup fails, so a half-made Zoe is removed here.
    deleteCognitoUser(userPoolId, email);
    throw err;
  }

  ensureAuthDir();
  writeFileSync(ZOE_FILE, JSON.stringify({ email, password }));
}

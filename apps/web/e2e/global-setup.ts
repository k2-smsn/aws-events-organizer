import { randomBytes } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { userProfileKey } from "../../../services/api/src/lib/core/keys";
import { aws, deleteCognitoUser, ensureAuthDir, stackOutputs, ZOE_FILE, ZOE_NAME } from "./stack";

// Runs once before every test run.
// It refuses to start near a demo reset, at 00:00 and 12:00 Philippine time, which is 16:00 and 04:00 UTC. The reset wipes
// the table and deletes every user who is not a demo account, so a run across it fails in confusing ways.
// It makes the throwaway student Zoe, with a profile, who does every student step that changes data, so visitors using
// the demo accounts at the same time never get in the way. Her email is new each run, and her password is random and only
// kept in the git ignored auth folder. The last test deletes her through the app, and global-teardown deletes her in
// Cognito if that test did not get there.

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

  const { userPoolId, tableName } = stackOutputs();
  const email = `e2e-zoe-${Date.now()}@example.com`;
  const password = `Zoe-${randomBytes(12).toString("base64url")}-Aa1`;
  const created = aws(["cognito-idp", "admin-create-user", "--user-pool-id", userPoolId, "--username", email, "--user-attributes", `Name=email,Value=${email}`, "Name=email_verified,Value=true", "--message-action", "SUPPRESS", "--output", "json"]);
  ensureAuthDir();
  try {
    aws(["cognito-idp", "admin-set-user-password", "--user-pool-id", userPoolId, "--username", email, "--password", password, "--permanent"]);
    aws(["cognito-idp", "admin-add-user-to-group", "--user-pool-id", userPoolId, "--username", email, "--group-name", "student"]);
    writeProfile(tableName, subOf(created), email);
  } catch (err) {
    // Playwright skips global-teardown when global-setup fails, so a half-made Zoe is removed here.
    deleteCognitoUser(userPoolId, email);
    throw err;
  }

  writeFileSync(ZOE_FILE, JSON.stringify({ email, password }));
}

// The user id is the sub attribute of the new Cognito user.
const subOf = (createUserJson: string): string => {
  const attributes = (JSON.parse(createUserJson) as { User: { Attributes: { Name: string; Value: string }[] } }).User.Attributes;
  const sub = attributes.find((a) => a.Name === "sub")?.Value;
  if (!sub) throw new Error("admin-create-user answered without a sub attribute.");
  return sub;
};

// Only the demo reset writes profiles, so a user made by hand has none, and applying to an org needs one. Zoe gets the same
// item the seed writes for a demo account. Deleting her account through the app turns it into a tombstone; if that test
// never runs, the next demo reset removes it. The item goes to the aws CLI through a file, so its quotes survive.
const writeProfile = (tableName: string, userId: string, email: string) => {
  const item = {
    ...toAttributes(userProfileKey(userId)),
    ...toAttributes({ userId, email, name: ZOE_NAME, createdAt: new Date().toISOString() }),
  };
  const file = path.join(path.dirname(ZOE_FILE), "zoe-profile.json");
  writeFileSync(file, JSON.stringify(item));
  try {
    aws(["dynamodb", "put-item", "--table-name", tableName, "--item", `file://${file}`, "--condition-expression", "attribute_not_exists(PK)"]);
  } finally {
    rmSync(file);
  }
};

const toAttributes = (values: Record<string, string>) => Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { S: v }]));

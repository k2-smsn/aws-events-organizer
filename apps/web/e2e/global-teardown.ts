import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { readThrowaway, REGION, stackOutputs, ZOE_FILE } from "./stack";

// Runs once after every test run (Step 14). The last test deletes the throwaway student through the app; if a test failed
// before that, she is deleted here in Cognito only (anything she left in the table goes at the next demo reset).
export default function globalTeardown() {
  if (!existsSync(ZOE_FILE)) return;
  const { email } = readThrowaway();
  const { userPoolId } = stackOutputs();
  try {
    execFileSync("aws", ["cognito-idp", "admin-delete-user", "--user-pool-id", userPoolId, "--username", email, "--region", REGION], { stdio: ["ignore", "pipe", "pipe"] });
    console.log(`Teardown: deleted the throwaway user ${email} in Cognito (the app did not delete it).`);
  } catch (err) {
    // UserNotFoundException is the normal case: the delete-account test already removed her.
    if (!String((err as { stderr?: unknown }).stderr ?? err).includes("UserNotFoundException")) throw err;
  }
  rmSync(ZOE_FILE);
}

import { existsSync, rmSync } from "node:fs";
import { deleteCognitoUser, readThrowaway, stackOutputs, ZOE_FILE } from "./stack";

// Runs once after every test run (Step 14). The last test deletes the throwaway student through the app; if a test failed
// before that, she is deleted here in Cognito only (anything she left in the table goes at the next demo reset).
export default function globalTeardown() {
  if (!existsSync(ZOE_FILE)) return;
  const { email } = readThrowaway();
  const { userPoolId } = stackOutputs();
  // Normally she is already gone (the delete-account test removed her), so nothing is deleted here.
  if (deleteCognitoUser(userPoolId, email)) console.log(`Teardown: deleted the throwaway user ${email} in Cognito (the app did not delete it).`);
  rmSync(ZOE_FILE);
}

import { Amplify } from "aws-amplify";
import { config } from "../config";

// Only the Auth part of Amplify is used (no Amplify backend or hosting): it signs users in with Cognito
// (SRP: the password never leaves the browser), keeps the tokens and refreshes them when they expire.
Amplify.configure({
  Auth: { Cognito: { userPoolId: config.userPoolId, userPoolClientId: config.appClientId } },
});

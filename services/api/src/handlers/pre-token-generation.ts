import type { PreTokenGenerationV2TriggerEvent } from "aws-lambda";
import { SELF_SERVICE_SCOPE } from "../lib/account/token-scopes";

// Cognito runs this before it hands out tokens: at every sign-in and every token refresh. It removes the scope that lets a
// user change their own account straight through Cognito with an access token. Without it, a visitor signed in to a
// shared demo account could call DeleteUser, ChangePassword or GlobalSignOut on Cognito directly, around every rule of
// this API: delete-account refuses demo accounts and cleans up before it deletes anyone. The web app never needs the
// scope: it only refreshes and revokes its own tokens, which work without it. The API's authorizer checks the token's
// signature, issuer and app client, not its scopes.
export const handler = async (event: PreTokenGenerationV2TriggerEvent): Promise<PreTokenGenerationV2TriggerEvent> => {
  event.response = {
    ...event.response,
    claimsAndScopeOverrideDetails: { accessTokenGeneration: { scopesToSuppress: [SELF_SERVICE_SCOPE] } },
  };
  return event;
};

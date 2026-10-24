import type { PreSignUpTriggerEvent } from "aws-lambda";

// Cognito Pre sign-up trigger: alters the sign-up request so the user is
// auto-confirmed and auto-verified (open sign-up without email).
export const handler = async (event: PreSignUpTriggerEvent) => {
  event.response.autoConfirmUser = true;
  event.response.autoVerifyEmail = true;
  return event;
};
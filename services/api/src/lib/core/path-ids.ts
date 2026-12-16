import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { json } from "./http";

// PATH IDS
// Every id in a route path, such as {orgId}, {eventId} or {userId}, is a UUID or a Cognito user id. A value longer than 64
// characters, or with characters other than letters, digits, dash and underscore, can never name a real item. It is
// refused with 400 before anything is read. Otherwise DynamoDB would refuse an oversized key with an error that becomes
// a 500. The {email} of DELETE /users/{email} is checked by its own handler.
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export const pathIdsError = (params: Record<string, string | undefined> | undefined): APIGatewayProxyStructuredResultV2 | null => {
  for (const [name, value] of Object.entries(params ?? {})) {
    if (name === "email") continue;
    if (value === undefined || !ID.test(value)) return json(400, { error: `${name}: invalid` });
  }
  return null;
};

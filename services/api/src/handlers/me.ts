import { getCaller, type ApiEvent } from "../lib/core/auth";
import { json } from "../lib/core/http";

// Returns the caller's user id and Cognito groups from the verified token.
export const handler = async (event: ApiEvent) => {
  const { userId, groups } = getCaller(event);
  return json(200, { userId, groups });
};
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Event type for routes protected by the Cognito JWT authorizer.
export type ApiEvent = APIGatewayProxyEventV2WithJWTAuthorizer;

// API Gateway delivers array claims as a string such as "[student admin]".
// This turns that into a real array.
const parseGroups = (raw: unknown): string[] => {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String);
  return String(raw).replace(/^\[|\]$/g, "").split(/[\s,]+/).filter(Boolean);
};

// Reads the caller's identity from the checked token.
// The authorizer only proves the token is valid. Permission checks happen in the handlers.
export const getCaller = (event: ApiEvent) => {
  const claims = event.requestContext.authorizer.jwt.claims;
  return {
    userId: String(claims.sub),
    groups: parseGroups(claims["cognito:groups"]),
  };
};
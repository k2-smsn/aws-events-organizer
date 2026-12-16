import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";

// Builds an API Gateway HTTP API (payload v2.0) response with a JSON body. Every answer is about one signed-in person, so
// no browser or proxy may keep a copy (no-store), and the browser must read it as JSON and nothing else (nosniff).
export const json = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  body: JSON.stringify(body),
});
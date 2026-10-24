import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";

// Builds an API Gateway HTTP API (payload v2.0) response with a JSON body.
export const json = (statusCode: number, body: unknown): APIGatewayProxyStructuredResultV2 => ({
  statusCode,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
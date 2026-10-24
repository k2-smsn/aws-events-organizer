import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { json } from "../lib/http";

// Public test endpoint (no authorizer).
export const handler = async (event: APIGatewayProxyEventV2) => {
  console.log("Received event:", JSON.stringify(event));
  return json(200, { message: "Hello from Terraform!" });
};
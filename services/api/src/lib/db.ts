import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";

// Created once per Lambda container so warm invocations reuse it.
// Credentials come from the Lambda execution role automatically.
// The Document client lets us read and write plain JS objects instead of
// DynamoDB's typed format ({ S: "..." }).
export const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

// Set by Terraform in each Lambda's environment block.
export const TABLE = process.env.TABLE_NAME as string;

// True when a conditional write was rejected because its condition was false
// (an expected outcome, not a real failure).
export const isConditionFailed = (err: unknown): boolean => err instanceof Error && err.name === "ConditionalCheckFailedException";
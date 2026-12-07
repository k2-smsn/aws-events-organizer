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

// True when a TransactWriteItems call was cancelled: one of its conditions was false,
// or another transaction touched the same item at the same moment.
export const isTransactionCanceled = (err: unknown): boolean =>
  err instanceof Error && err.name === "TransactionCanceledException";

// Why each item of a cancelled transaction failed, in the same order as the TransactItems array.
// An item that was fine reports "None"; one whose condition was false reports "ConditionalCheckFailed".
export const cancellationCodes = (err: unknown): (string | undefined)[] =>
  ((err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons ?? []).map((r) => r.Code);
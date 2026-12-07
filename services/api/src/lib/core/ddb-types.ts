import type { TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";

// One item of a DynamoDB transaction.
export type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

// One update, shaped so it works both as an UpdateCommand and as an item of a transaction.
export type UpdateInput = {
  TableName: string;
  Key: Record<string, string>;
  UpdateExpression: string;
  ConditionExpression: string;
  ExpressionAttributeNames: Record<string, string>;
  ExpressionAttributeValues: Record<string, unknown>;
};

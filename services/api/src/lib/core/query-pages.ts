import { QueryCommand, type QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { ddb } from "./db";

type Item = Record<string, unknown>;

// Every page of a query, one at a time. The next page is read only when the caller asks for it, so a loop that
// stops early reads no further page.
export async function* queryPages(input: QueryCommandInput): AsyncGenerator<Item[]> {
  let startKey: Record<string, unknown> | undefined;
  do {
    const page = await ddb.send(new QueryCommand(startKey ? { ...input, ExclusiveStartKey: startKey } : input));
    startKey = page.LastEvaluatedKey;
    yield (page.Items ?? []) as Item[];
  } while (startKey);
}

// Every item of a query, all pages read.
export const queryAll = async (input: QueryCommandInput): Promise<Item[]> => {
  const items: Item[] = [];
  for await (const page of queryPages(input)) items.push(...page);
  return items;
};

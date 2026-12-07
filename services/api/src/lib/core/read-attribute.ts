import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "./db";

// One text attribute of one item, read only for its wording (a title or a name in a note or a log entry). Best effort: a
// failed or empty read gives undefined instead of failing the work around it, and the failure is logged as "<what> read failed".
export const readAttribute = async (key: Record<string, string>, attribute: string, what: string, id: string): Promise<string | undefined> => {
  try {
    const alias = `#${attribute}`;
    const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: key, ProjectionExpression: alias, ExpressionAttributeNames: { [alias]: attribute } }));
    return found.Item?.[attribute] as string | undefined;
  } catch (err) {
    console.error(`${what} read failed`, id, err);
    return undefined;
  }
};

import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../core/db";
import { orgMetaKey } from "../core/keys";

// The org's name for a note. Best effort, like readEventTitle: a decision is more important than the wording of its note, so a
// failed or empty read gives undefined (the note then says "the org") instead of failing the work.
export const readOrgName = async (orgId: string): Promise<string | undefined> => {
  try {
    const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ProjectionExpression: "#name", ExpressionAttributeNames: { "#name": "name" } }));
    return found.Item?.name as string | undefined;
  } catch (err) {
    console.error("org name read failed", orgId, err);
    return undefined;
  }
};

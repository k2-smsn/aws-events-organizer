import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../core/db";
import { userProfileKey } from "../core/keys";

// A user's name from their profile, for the activity log of an admin action (an admin may not be a member of the org, so
// there is no membership item to take it from). Best effort, like readOrgName: the log entry keeps the user's id either way,
// and a failed or empty read gives undefined instead of failing the action.
export const readUserName = async (userId: string): Promise<string | undefined> => {
  try {
    const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: userProfileKey(userId), ProjectionExpression: "#name", ExpressionAttributeNames: { "#name": "name" } }));
    return found.Item?.name as string | undefined;
  } catch (err) {
    console.error("user name read failed", userId, err);
    return undefined;
  }
};

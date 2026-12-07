import { readAttribute } from "../core/read-attribute";
import { userProfileKey } from "../core/keys";

// A user's name from their profile, for the activity log of an admin action (an admin may not be a member of the org, so
// there is no membership item to take it from). Best effort, like readOrgName: the log entry keeps the user's id either way,
// and a failed or empty read gives undefined instead of failing the action.
export const readUserName = (userId: string): Promise<string | undefined> => readAttribute(userProfileKey(userId), "name", "user name", userId);

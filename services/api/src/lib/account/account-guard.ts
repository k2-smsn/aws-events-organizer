import { TABLE } from "../core/db";
import type { TransactItem } from "../core/ddb-types";
import { userProfileKey } from "../core/keys";

// A deleted account leaves a TOMBSTONE profile, USER#id / PROFILE with deletedAt and no email, see
// lib/account/account-deletion.ts, so payments and log entries that keep the user's id still point at a user who exists.
// The account is gone from Cognito, but an access token it got before the deletion still passes the API's JWT check until
// it expires, after 5 minutes. This file keeps such a token from making new things for the deleted user. Small on purpose,
// because claim-ticket and apply-to-org import it.

export const ACCOUNT_DELETED = "This account was deleted";

// One item of a transaction that makes something new for the user. It fails once the profile is a tombstone. A missing
// profile passes, because attribute_not_exists is true for an item that does not exist, so it never blocks an unknown user.
// Example: Ana's old tab claims a ticket 2 minutes after she deleted her account. This check fails, 403, no ticket.
export const notDeletedCheck = (userId: string): TransactItem => ({
  ConditionCheck: {
    TableName: TABLE,
    Key: userProfileKey(userId),
    ConditionExpression: "attribute_not_exists(#deletedAt)",
    ExpressionAttributeNames: { "#deletedAt": "deletedAt" },
  },
});

// Is this profile item a tombstone? (For a handler that has read the profile anyway.)
export const isDeletedProfile = (profile: Record<string, unknown> | undefined): boolean => typeof profile?.deletedAt === "string";

import { TABLE } from "../core/db";
import type { TransactItem } from "../core/ddb-types";
import { userProfileKey } from "../core/keys";

// A deleted account (12i) leaves a TOMBSTONE profile (USER#id / PROFILE with deletedAt, no email; lib/account-deletion.ts), so
// payments and log entries that keep the user's id still point at a user who exists. The account is gone from Cognito, but an
// access token it got before the deletion still passes the API's JWT check until it expires (5 minutes). This file is what
// keeps such a token from making new things for the deleted user. Small on purpose: claim-ticket and apply-to-org import it.

export const ACCOUNT_DELETED = "This account was deleted";

// One item of a transaction that makes something new for the user: it fails once the profile is a tombstone. A missing
// profile passes (attribute_not_exists is true for an item that does not exist), so it never blocks a user it knows nothing of.
//   Example: Ana's old tab claims a ticket 2 minutes after she deleted her account -> this check fails -> 403, no ticket.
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

import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "./db";
import type { TransactItem } from "./ddb-types";
import { memberKey, MEMBER_TERMS_PK } from "./keys";
import { noteItem } from "./notification-items";
import { membershipExpiredText } from "./notification-rules";

// The hourly "membership expired" sweeper's DynamoDB expressions (12a). Every attribute name is an alias (tests/expressions.test.ts
// checks this).

// The paid terms that have ended: GSI3 MEMBERTERMS / term end <= now (memberTermGsi3). Only members whose paid term has not been
// refunded or noted yet carry these keys, so the answer is usually empty. GSI3 projects every attribute. A GSI read is eventually
// consistent: a term paid or refunded a moment ago may still show its old state here, so the transaction re-checks it.
export const endedTermsQuery = (now: string, limit: number, startKey?: Record<string, unknown>): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI3",
  KeyConditionExpression: "#g3pk = :terms AND #g3sk <= :now",
  ExpressionAttributeNames: { "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" },
  ExpressionAttributeValues: { ":terms": MEMBER_TERMS_PK, ":now": now },
  Limit: limit,
  ...(startKey && { ExclusiveStartKey: startKey }),
});

// Positions of the items in the expiry transaction.
export const EXPIRY_ITEM = { member: 0, note: 1 } as const;

// One note per paid term: the member leaves the index AND gets the note, or neither. The condition checks that the member still
// lists THIS term, so a member who paid for a new term (another term end), was refunded (keys removed) or was noted by an
// overlapping run is refused and gets no second note.
//   0 member: expiryNotedAt = now, the GSI3 keys removed
//   1 note:   "Your membership in X has expired. ..."
export const expiryNoteItems = (p: { orgId: string; userId: string; termEndsAt: string; orgName?: string; now: string }): TransactItem[] => [
  {
    Update: {
      TableName: TABLE,
      Key: memberKey(p.orgId, p.userId),
      UpdateExpression: "SET #notedAt = :now REMOVE #g3pk, #g3sk",
      ConditionExpression: "#g3pk = :terms AND #g3sk = :termEndsAt",
      ExpressionAttributeNames: { "#notedAt": "expiryNotedAt", "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" },
      ExpressionAttributeValues: { ":now": p.now, ":terms": MEMBER_TERMS_PK, ":termEndsAt": p.termEndsAt },
    },
  },
  noteItem({ userId: p.userId, now: p.now, text: membershipExpiredText(p.orgName), refs: { orgId: p.orgId } }),
];

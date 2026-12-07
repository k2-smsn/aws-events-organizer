import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem, UpdateInput } from "../core/ddb-types";
import { memberKey, MEMBER_PREFIX, orgMetaKey, orgPk, TERM_ENDS_PK } from "../core/keys";
import { noteItem } from "../notifications/notification-items";
import { membershipEndedText } from "../notifications/notification-rules";

// The DynamoDB expressions of the hourly membership ended sweeper. Every attribute name is an alias, and
// tests/lib/expressions.test.ts checks this.

// The orgs whose term has ended and whose notes are not done yet: GSI3 TERMENDS / term end up to now, see termEndGsi3, set
// by update-org. Usually empty. GSI3 projects every attribute, so the org's name, fee and termId come with it. A GSI read is
// eventually consistent, so an org whose date was changed a moment ago may still show its old date here. That is why every
// write below checks the org again.
export const endedTermsQuery = (now: string): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI3",
  KeyConditionExpression: "#g3pk = :terms AND #g3sk <= :now",
  ExpressionAttributeNames: { "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" },
  ExpressionAttributeValues: { ":terms": TERM_ENDS_PK, ":now": now },
});

// Who was a member when the term ended (lib/membership.ts): the approved members who joined it and, in a term with a fee, also
// paid for it. Only those not told yet about this term.
const memberWhoEnded = (paidOnly: boolean) => ({
  expression: `#status = :approved AND #joined = :termId${paidOnly ? " AND #paidTerm = :termId" : ""} AND (attribute_not_exists(#noted) OR #noted <> :termId)`,
  names: { "#status": "status", "#joined": "joinedTermId", "#noted": "expiryNotedTermId", ...(paidOnly && { "#paidTerm": "paidTermId" }) },
});

// The members of one org whose membership ended with this term (see memberWhoEnded). They sit in the org's own partition. A
// consistent read; the filter runs after the read, so a page can hold fewer than `limit` members.
export const endedMembersQuery = (p: { orgId: string; termId: string; paidOnly: boolean; limit: number }): QueryCommandInput => {
  const who = memberWhoEnded(p.paidOnly);
  return {
    TableName: TABLE,
    KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :prefix)",
    FilterExpression: who.expression,
    ExpressionAttributeNames: { "#pk": "PK", "#sk": "SK", ...who.names },
    ExpressionAttributeValues: { ":pk": orgPk(p.orgId), ":prefix": MEMBER_PREFIX, ":approved": "approved", ":termId": p.termId },
    ConsistentRead: true,
    Limit: p.limit,
  };
};

// The org still runs THIS term and it has ended (the officers may have moved the date since the query).
const termEndedCondition = (p: { termId: string; now: string }) => ({
  ConditionExpression: "#term = :termId AND #ends <= :now",
  ExpressionAttributeNames: { "#term": "termId", "#ends": "membershipExpiresAt" },
  ExpressionAttributeValues: { ":termId": p.termId, ":now": p.now },
});

// Positions of the items in the expiry transaction of one member.
export const EXPIRY_ITEM = { member: 0, org: 1, note: 2 } as const;

// One note per member and term: the member is marked AND gets the note, or neither. The conditions check again what the
// queries read, so a member who was refunded, removed or already told by an overlapping run is refused, and so is every
// member of an org whose term was moved to a later date in the meantime.
// Item 0, the member: expiryNotedTermId becomes the term, only if they still count as having ended with it, see
// memberWhoEnded, and were not told yet.
// Item 1, the org: a ConditionCheck that it still runs this term and that the term has ended.
// Item 2, the note: the membership in the org has ended.
export const expiryNoteItems = (p: { orgId: string; userId: string; termId: string; paidOnly: boolean; orgName?: string; now: string }): TransactItem[] => {
  const org = termEndedCondition(p);
  const who = memberWhoEnded(p.paidOnly);
  return [
    {
      Update: {
        TableName: TABLE,
        Key: memberKey(p.orgId, p.userId),
        UpdateExpression: "SET #noted = :termId",
        ConditionExpression: who.expression,
        ExpressionAttributeNames: who.names,
        ExpressionAttributeValues: { ":termId": p.termId, ":approved": "approved" },
      },
    },
    { ConditionCheck: { TableName: TABLE, Key: orgMetaKey(p.orgId), ...org } },
    noteItem({ userId: p.userId, now: p.now, text: membershipEndedText(p.orgName), refs: { orgId: p.orgId } }),
  ];
};

// The org's notes are done: it leaves the index, but only if it still runs this ended term, so a
// date the officers set in the meantime is never taken off.
export const termDoneUpdate = (p: { orgId: string; termId: string; now: string }): UpdateInput => {
  const org = termEndedCondition(p);
  return {
    TableName: TABLE,
    Key: orgMetaKey(p.orgId),
    UpdateExpression: "REMOVE #g3pk, #g3sk",
    ConditionExpression: org.ConditionExpression,
    ExpressionAttributeNames: { ...org.ExpressionAttributeNames, "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" },
    ExpressionAttributeValues: org.ExpressionAttributeValues,
  };
};

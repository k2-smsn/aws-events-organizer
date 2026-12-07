import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem, UpdateInput } from "../core/ddb-types";
import { eventGsi1Sk, orgMetaKey, orgPk, termEndGsi3 } from "../core/keys";

// The writes and reads of deactivating and reactivating an org (12d, set-org-status). The rules of an inactive org are in
// lib/org-status.ts.

// Deactivate: the org becomes inactive, with when, by whom and why. The TERMENDS index keys (GSI3) go, so the hourly
// "membership ended" sweeper skips the org while it is inactive. Only an active org can be deactivated.
//   Example: the admin deactivates Chess Club on 1 March -> status inactive, deactivatedAt 1 March, deactivateReason
//   "The org has closed.", and no GSI3PK / GSI3SK.
export const deactivateUpdate = (p: { orgId: string; by: string; reason: string; now: string }): UpdateInput => ({
  TableName: TABLE,
  Key: orgMetaKey(p.orgId),
  UpdateExpression: "SET #status = :inactive, #at = :now, #by = :by, #reason = :reason, #updatedAt = :now REMOVE #g3pk, #g3sk",
  ConditionExpression: "#status = :active",
  ExpressionAttributeNames: {
    "#status": "status",
    "#at": "deactivatedAt",
    "#by": "deactivatedBy",
    "#reason": "deactivateReason",
    "#updatedAt": "updatedAt",
    "#g3pk": "GSI3PK",
    "#g3sk": "GSI3SK",
  },
  ExpressionAttributeValues: { ":inactive": "inactive", ":active": "active", ":now": p.now, ":by": p.by, ":reason": p.reason },
});

// Reactivate: the org is active again and the deactivation fields go (the activity log keeps the history). An org with a term
// end date goes back on the TERMENDS index, so if the term ended meanwhile the hourly sweeper sends the "membership ended"
// notes then. Only an inactive org can be reactivated.
export const reactivateUpdate = (p: { orgId: string; termEndsAt: string | undefined; now: string }): UpdateInput => ({
  TableName: TABLE,
  Key: orgMetaKey(p.orgId),
  UpdateExpression: `SET #status = :active, #updatedAt = :now${p.termEndsAt !== undefined ? ", #g3pk = :g3pk, #g3sk = :g3sk" : ""} REMOVE #at, #by, #reason`,
  ConditionExpression: "#status = :inactive",
  ExpressionAttributeNames: {
    "#status": "status",
    "#updatedAt": "updatedAt",
    "#at": "deactivatedAt",
    "#by": "deactivatedBy",
    "#reason": "deactivateReason",
    ...(p.termEndsAt !== undefined && { "#g3pk": "GSI3PK", "#g3sk": "GSI3SK" }),
  },
  ExpressionAttributeValues: {
    ":active": "active",
    ":inactive": "inactive",
    ":now": p.now,
    ...(p.termEndsAt !== undefined && { ":g3pk": termEndGsi3(p.termEndsAt).GSI3PK, ":g3sk": termEndGsi3(p.termEndsAt).GSI3SK }),
  },
});

// A transaction item that holds only while the org is not inactive. Publishing an event carries it, so an event published at
// the same moment as a deactivation is either seen by the deactivation (and recalled) or refused.
export const orgNotInactiveCheck = (orgId: string): TransactItem => ({
  ConditionCheck: {
    TableName: TABLE,
    Key: orgMetaKey(orgId),
    ConditionExpression: "#status <> :inactive",
    ExpressionAttributeNames: { "#status": "status" },
    ExpressionAttributeValues: { ":inactive": "inactive" },
  },
});

// The org's events that start after `now` (GSI1: ORG#id / EVENT#startsAt), every status, ids only. The index is eventually
// consistent, so the caller reads each event again (consistent) before deciding whether to recall it.
export const upcomingOrgEventsQuery = (p: { orgId: string; now: string; startKey?: Record<string, unknown> }): QueryCommandInput => ({
  TableName: TABLE,
  IndexName: "GSI1",
  KeyConditionExpression: "#pk = :pk AND #sk BETWEEN :from AND :to",
  ExpressionAttributeNames: { "#pk": "GSI1PK", "#sk": "GSI1SK" },
  ExpressionAttributeValues: { ":pk": orgPk(p.orgId), ":from": eventGsi1Sk(p.now), ":to": eventGsi1Sk("9999") },
  ProjectionExpression: "eventId",
  ...(p.startKey && { ExclusiveStartKey: p.startKey }),
});

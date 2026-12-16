import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, type LogActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import type { TransactItem } from "../lib/core/ddb-types";
import { parseRecallBody, recallBlocker, recallItems } from "../lib/events/event-recall";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventMetaKey, orgMetaKey } from "../lib/core/keys";
import { queryAll } from "../lib/core/query-pages";
import { deactivateUpdate, reactivateUpdate, upcomingOrgEventsQuery } from "../lib/orgs/org-deactivation";
import { deactivationRecallReason, isOrgInactive } from "../lib/orgs/org-status";
import { readUserName } from "../lib/account/user-name";

type Item = Record<string, unknown>;

// A transaction that fails only because another one touches the same item at that instant (a ticket claim checks the event
// item too) is retried.
const MAX_ATTEMPTS = 5;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const CHANGED = "The org changed while you were saving. Reload it and try again.";

const readOrg = async (orgId: string) =>
  (await ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true }))).Item;

// One event: read it again, consistently, because the index may be behind, and recall it if it is still published and has
// not started. It uses the existing recall, the event marked recalled plus the RECALL# job that starts process-recall, and
// its own activity log entry. Answers recalled, skipped for a draft, an event already recalled or started, or failed when
// it kept conflicting.
const recallOne = async (p: { orgId: string; eventId: string; actor: LogActor; reason: string; now: string }) => {
  for (let attempt = 1; ; attempt++) {
    const ev = (await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(p.eventId), ConsistentRead: true }))).Item;
    if (recallBlocker(ev, p.orgId, p.now)) return "skipped" as const;
    const items: TransactItem[] = [
      ...recallItems({ eventId: p.eventId, orgId: p.orgId, recalledBy: p.actor.id, reason: p.reason, now: p.now }),
      logItem({ orgId: p.orgId, action: "event.recalled", actor: p.actor, now: p.now, target: { eventId: p.eventId, name: ev!.title as string }, details: { reason: p.reason } }),
    ];
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      return "recalled" as const;
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      // A failed condition means the event changed after the read, and the next round reads it again. Anything else is a conflict.
      if (attempt >= MAX_ATTEMPTS) return "failed" as const;
      if (!cancellationCodes(err).includes("ConditionalCheckFailed")) await sleep(20 * attempt + Math.random() * 40);
    }
  }
};

// Recall every upcoming published event of the org. Ids come from the index; each event is decided on its own fresh read.
const recallUpcoming = async (p: { orgId: string; actor: LogActor; reason: string; now: string }) => {
  const eventIds = (await queryAll(upcomingOrgEventsQuery({ orgId: p.orgId, now: p.now }))).map((item) => item.eventId as string);
  const results = await Promise.all(eventIds.map((eventId) => recallOne({ ...p, eventId })));
  return { recalled: results.filter((r) => r === "recalled").length, failed: results.filter((r) => r === "failed").length };
};

// POST /orgs/{orgId}/deactivate with a reason: the global admin closes an org. In this order:
// First ONE transaction: the org becomes inactive, leaves the TERMENDS index, and gets the org.deactivated log entry. From
// then on every officer change answers 409, see lib/orgs/org-access.ts, and nobody can publish.
// Then every upcoming published event is recalled with the existing recall. process-recall refunds paid tickets IN FULL and
// sends the notes. The ticket holders read that the org was deactivated, with the reason.
// Calling it again on an inactive org changes nothing about the org and only finishes recalls left over by a run that
// stopped halfway, with the reason stored at the time. Answer: 200 with orgId, status, deactivatedAt, recalled and failed.
// A failed count above 0 means some events kept conflicting, so call it again.
const deactivate = async (orgId: string, adminId: string, body: string | undefined) => {
  const parsed = parseRecallBody(body);
  if (!parsed.ok) return json(400, { error: parsed.error });

  let org = await readOrg(orgId);
  if (!org) return json(404, { error: "Org not found" });

  const now = new Date().toISOString();
  const adminName = await readUserName(adminId); // best effort
  const actor: LogActor = { id: adminId, ...(adminName && { name: adminName }) };

  if (!isOrgInactive(org)) {
    try {
      await ddb.send(
        new TransactWriteCommand({
          TransactItems: [
            { Update: deactivateUpdate({ orgId, by: adminId, reason: parsed.reason, now }) },
            logItem({ orgId, action: "org.deactivated", actor, now, details: { reason: parsed.reason } }),
          ],
        })
      );
      org = { ...org, status: "inactive", deactivatedAt: now, deactivateReason: parsed.reason };
    } catch (err) {
      if (!isTransactionCanceled(err)) throw err;
      // Someone else deactivated it at the same moment: go on as a second call would. Anything else: reload.
      org = await readOrg(orgId);
      if (!isOrgInactive(org)) return json(409, { error: CHANGED });
    }
  }

  const reason = deactivationRecallReason(org!.name as string, (org!.deactivateReason as string | undefined) ?? parsed.reason);
  const counts = await recallUpcoming({ orgId, actor, reason, now });
  return json(200, { orgId, status: "inactive", deactivatedAt: org!.deactivatedAt as string, ...counts });
};

// POST /orgs/{orgId}/reactivate: the org is active again (one transaction with the org.reactivated log entry). Recalled events
// stay recalled (a recall is final); pending applications can be decided again.
const reactivate = async (orgId: string, adminId: string) => {
  const org: Item | undefined = await readOrg(orgId);
  if (!org) return json(404, { error: "Org not found" });
  if (!isOrgInactive(org)) return json(409, { error: "This org is already active" });

  const now = new Date().toISOString();
  const adminName = await readUserName(adminId); // best effort
  const termEndsAt = typeof org.membershipExpiresAt === "string" ? org.membershipExpiresAt : undefined;
  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          { Update: reactivateUpdate({ orgId, termEndsAt, now }) },
          logItem({ orgId, action: "org.reactivated", actor: { id: adminId, ...(adminName && { name: adminName }) }, now }),
        ],
      })
    );
  } catch (err) {
    if (isTransactionCanceled(err)) return json(409, { error: CHANGED });
    throw err;
  }
  return json(200, { orgId, status: "active" });
};

// One Lambda, two routes (decided by the route key). Only the global admin group may call either.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId, groups } = getCaller(event);
  if (!groups.includes("admin")) return json(403, { error: "Admin only" });
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  if (event.routeKey === "POST /orgs/{orgId}/deactivate") return deactivate(orgId, userId, event.body);
  if (event.routeKey === "POST /orgs/{orgId}/reactivate") return reactivate(orgId, userId);
  return json(404, { error: "Not found" });
};

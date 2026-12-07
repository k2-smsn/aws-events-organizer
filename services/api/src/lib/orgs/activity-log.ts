import { randomUUID } from "node:crypto";
import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import type { TransactItem } from "../core/ddb-types";
import { orgLogKey, orgLogPk } from "../core/keys";
import { formatPhp } from "../notifications/notification-rules";

// The org activity log: a permanent record of who did what in an org, for accountability. Every change an officer, the
// Director or the admin makes is written as ONE extra Put inside the transaction of the change itself, so an entry exists
// exactly when the change happened, and an action whose entry cannot be written does not happen. Entries are never edited
// or deleted, no route does it, and never expire. Student actions and automatic work are not logged, because their own
// items, the member, ticket and payment, keep those. One exception: deleting an account, the student's own or by the admin,
// writes member.account_deleted in every org the user had a membership in, because the member then leaves the officers' lists.
// Example: Ben approves Ana's application. The entry is ORGLOG#org1 / 2030-01-01T02:00:00.000Z-1a2b3c4d with action
// member.approved, actorId ben, actorName Ben Cruz, userId ana and targetName Ana Reyes.

// member.fee_refund_requested is no longer written, because officers do not refund fees. It stays so older entries still read well.
export const LOG_ACTIONS = [
  "org.created",
  "org.director_set",
  "org.updated",
  "org.logo_set",
  "org.logo_removed",
  "org.deactivated",
  "org.reactivated",
  "role.created",
  "role.updated",
  "role.deleted",
  "member.approved",
  "member.rejected",
  "member.role_set",
  "member.role_removed",
  "member.fee_refund_requested",
  "member.removed",
  "member.account_deleted",
  "event.created",
  "event.updated",
  "event.deleted",
  "event.published",
  "event.unpublished",
  "event.prices_set",
  "event.cover_set",
  "event.cover_removed",
  "event.recalled",
  "tier.added",
  "tier.replaced",
  "tier.deleted",
] as const;
export type LogAction = (typeof LOG_ACTIONS)[number];

// A stored value: what a field held. Long text is cut so one entry stays small.
export type LogValue = string | number | boolean | null;
export const MAX_LOG_TEXT = 200;

// One edited field: what it held before and after.
export type LogChange = { field: string; from: LogValue; to: LogValue };

// Who did it. The name is the one they had at that moment, because names can change later. The id is what counts.
export type LogActor = { id: string; name?: string };

// What it was done to. Only the ids that apply. name is the member's name, the event's or role's title, or the tier's name.
export type LogTarget = { userId?: string; eventId?: string; roleId?: string; tierId?: string; name?: string };

export type LogEntry = {
  orgId: string;
  action: LogAction;
  actor: LogActor;
  now: string;
  target?: LogTarget;
  changes?: LogChange[]; // an edit: each changed field, before and after
  details?: Record<string, LogValue>; // a creation or a one-off action: what it was made with, such as a recall's reason
};

// A stored value from anything a field may hold. Lists (role permissions) become "a, b"; objects become JSON; undefined
// (a field that was not set) becomes null, because an item must never hold undefined.
export const logValue = (value: unknown): LogValue => {
  if (value === undefined || value === null) return null;
  if (typeof value === "number" || typeof value === "boolean") return value;
  const text = typeof value === "string" ? value : Array.isArray(value) ? value.map(String).join(", ") : JSON.stringify(value);
  return text.length > MAX_LOG_TEXT ? `${text.slice(0, MAX_LOG_TEXT - 3)}...` : text;
};

// The fields of `after` whose value differs from `before` (compared as stored values, so ["a","b"] and "a, b" are equal).
// Only the fields in `after` are looked at: an edit names the fields it sent.
export const fieldChanges = (before: Record<string, unknown>, after: Record<string, unknown>): LogChange[] =>
  Object.entries(after)
    .map(([field, to]) => ({ field, from: logValue(before[field]), to: logValue(to) }))
    .filter((c) => c.from !== c.to);

// Like fieldChanges, but for a full replacement: a field that is in `before` and missing from `after` was removed (to: null).
export const allFieldChanges = (before: Record<string, unknown>, after: Record<string, unknown>): LogChange[] =>
  fieldChanges(before, { ...Object.fromEntries(Object.keys(before).map((k) => [k, undefined])), ...after });

// A list of named things, such as an event's tiers, as flat fields named after the thing and the field, so each price can be
// compared on its own. The id and the name themselves are left out.
// Example: a tier t1 named General with priceCents 15000 gives the field General.priceCents with 15000.
export const namedFields = (list: readonly { name: string }[]): Record<string, unknown> =>
  Object.fromEntries(list.flatMap((item) => Object.entries(item).filter(([k]) => k !== "name" && k !== "tierId").map(([k, v]) => [`${item.name}.${k}`, v])));

// An entry id: the time first (text order is time order), then 8 random hex characters (the same format as inbox note ids).
export const newLogId = (now: string): string => `${now}-${randomUUID().replaceAll("-", "").slice(0, 8)}`;

// What an entry is about, for a later index of everything about one thing: the member, the event, which a tier belongs to,
// the role, or the org itself. DynamoDB fills a new index from existing items, so storing it now is enough.
export const logSubject = (target: LogTarget | undefined): string => {
  if (target?.userId) return `MEMBER#${target.userId}`;
  if (target?.eventId) return `EVENT#${target.eventId}`;
  if (target?.roleId) return `ROLE#${target.roleId}`;
  return "ORG";
};

// The entry as one item of the change's transaction. The condition only guards against writing over an existing entry.
// Optional parts are added only when present (never undefined in an item).
export const logItem = (e: LogEntry): TransactItem => {
  const id = newLogId(e.now);
  const t = e.target ?? {};
  return {
    Put: {
      TableName: TABLE,
      Item: {
        ...orgLogKey(e.orgId, id),
        id,
        orgId: e.orgId,
        action: e.action,
        actorId: e.actor.id,
        ...(e.actor.name !== undefined && { actorName: e.actor.name }),
        subject: logSubject(e.target),
        ...(t.userId !== undefined && { userId: t.userId }),
        ...(t.eventId !== undefined && { eventId: t.eventId }),
        ...(t.roleId !== undefined && { roleId: t.roleId }),
        ...(t.tierId !== undefined && { tierId: t.tierId }),
        ...(t.name !== undefined && { targetName: t.name }),
        ...(e.changes !== undefined && e.changes.length > 0 && { changes: e.changes }),
        ...(e.details !== undefined && { details: e.details }),
        createdAt: e.now,
      },
      ConditionExpression: "attribute_not_exists(#pk)",
      ExpressionAttributeNames: { "#pk": "PK" },
    },
  };
};

// One page of an org's log, newest first. A consistent read: an action shows the moment it succeeded.
export const orgLogsQuery = (p: { orgId: string; limit: number; startKey?: Record<string, string> }): QueryCommandInput => ({
  TableName: TABLE,
  KeyConditionExpression: "#pk = :pk",
  ExpressionAttributeNames: { "#pk": "PK" },
  ExpressionAttributeValues: { ":pk": orgLogPk(p.orgId) },
  ScanIndexForward: false,
  ConsistentRead: true,
  Limit: p.limit,
  ...(p.startKey && { ExclusiveStartKey: p.startKey }),
});

// READING

// The sentence of an entry, made when it is read from what was stored (who, what, to what), so the wording can improve
// without touching old entries. The stored ids and values are the record; the sentence is only the display.
//   Example: "Ben Cruz approved Ana Reyes's application."
const VERBS: Record<LogAction, (target: string) => string> = {
  "org.created": () => "created the org",
  "org.director_set": (t) => `made ${t} the Director`,
  "org.updated": () => "changed the org settings",
  "org.logo_set": () => "set the org logo",
  "org.logo_removed": () => "removed the org logo",
  "org.deactivated": () => "deactivated the org",
  "org.reactivated": () => "reactivated the org",
  "role.created": (t) => `created the role ${t}`,
  "role.updated": (t) => `changed the role ${t}`,
  "role.deleted": (t) => `deleted the role ${t}`,
  "member.approved": (t) => `approved ${t}'s application`,
  "member.rejected": (t) => `declined ${t}'s application`,
  "member.role_set": (t) => `changed ${t}'s role`,
  "member.role_removed": (t) => `removed ${t}'s role`,
  "member.fee_refund_requested": (t) => `asked to refund ${t}'s membership fee`,
  "member.removed": (t) => `removed ${t} from the org`,
  "member.account_deleted": (t) => `deleted the account of ${t}`,
  "event.created": (t) => `created the event ${t}`,
  "event.updated": (t) => `edited the event ${t}`,
  "event.deleted": (t) => `deleted the draft event ${t}`,
  "event.published": (t) => `published the event ${t}`,
  "event.unpublished": (t) => `unpublished the event ${t}`,
  "event.prices_set": (t) => `changed the visibility and prices of ${t}`,
  "event.cover_set": (t) => `set the cover of ${t}`,
  "event.cover_removed": (t) => `removed the cover of ${t}`,
  "event.recalled": (t) => `recalled the event ${t}`,
  "tier.added": (t) => `added the tier ${t}`,
  "tier.replaced": (t) => `changed the tier ${t}`,
  "tier.deleted": (t) => `deleted the tier ${t}`,
};

const isLogAction = (value: unknown): value is LogAction => typeof value === "string" && (LOG_ACTIONS as readonly string[]).includes(value);

export const logText = (item: Record<string, unknown>): string => {
  const actor = typeof item.actorName === "string" && item.actorName ? item.actorName : "Someone";
  const target = typeof item.targetName === "string" && item.targetName ? item.targetName : "(unnamed)";
  if (!isLogAction(item.action)) return `${actor} did ${String(item.action)}.`;
  return `${actor} ${VERBS[item.action](target)}.`;
};

// A value for display: money fields (their names end in "Cents") as "PHP 150.00".
const shown = (field: string, value: LogValue): LogValue => (/Cents$/.test(field) && typeof value === "number" ? formatPhp(value) : value);

export type LogRow = {
  id: string;
  at: string;
  action: string;
  text: string;
  actorId: string;
  actorName: string | null;
  refs: { userId?: string; eventId?: string; roleId?: string; tierId?: string };
  changes: LogChange[];
  details: Record<string, LogValue>;
};

export const toLogRow = (item: Record<string, unknown>): LogRow => {
  const changes = Array.isArray(item.changes) ? (item.changes as LogChange[]) : [];
  const details = (item.details as Record<string, LogValue> | undefined) ?? {};
  return {
    id: item.id as string,
    at: item.createdAt as string,
    action: item.action as string,
    text: logText(item),
    actorId: item.actorId as string,
    actorName: (item.actorName as string | undefined) ?? null,
    refs: {
      ...(typeof item.userId === "string" && { userId: item.userId }),
      ...(typeof item.eventId === "string" && { eventId: item.eventId }),
      ...(typeof item.roleId === "string" && { roleId: item.roleId }),
      ...(typeof item.tierId === "string" && { tierId: item.tierId }),
    },
    changes: changes.map((c) => ({ field: c.field, from: shown(c.field, c.from), to: shown(c.field, c.to) })),
    details: Object.fromEntries(Object.entries(details).map(([k, v]) => [k, shown(k, v)])),
  };
};

// The actor of an org action: the caller's id and the name on their membership (requireOrgAccess read it already).
export const orgActor = (id: string, access: { name?: string }): LogActor => ({ id, ...(access.name !== undefined && { name: access.name }) });

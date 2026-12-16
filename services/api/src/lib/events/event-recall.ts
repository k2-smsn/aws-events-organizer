import { TABLE } from "../core/db";
import { CONTROL_CHARS_MESSAGE, hasControlChars } from "../core/text";
import type { TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { eventMetaKey, recallJobKey } from "../core/keys";

type Item = Record<string, unknown>;
type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

export const REASON_MIN = 5;
export const REASON_MAX = 500;

// Body of POST /orgs/{orgId}/events/{eventId}/recall: exactly a reason. Written by hand, with no Zod, to keep the bundle small.
// The reason is shown to ticket holders, so it is required. It is trimmed before it is checked and stored.
export const parseRecallBody = (raw: string | undefined): { ok: true; reason: string } | { ok: false; error: string } => {
  let value: unknown;
  try {
    value = JSON.parse(raw ?? "");
  } catch {
    return { ok: false, error: "Body must be valid JSON" };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, error: "Body must be a JSON object" };
  }
  const body = value as Record<string, unknown>;
  const extra = Object.keys(body).find((k) => k !== "reason");
  if (extra) return { ok: false, error: `Unrecognized key: "${extra}"` };
  if (body.reason === undefined) return { ok: false, error: "reason: is required" };
  if (typeof body.reason !== "string") return { ok: false, error: "reason: must be text" };
  const reason = body.reason.trim();
  if (reason.length < REASON_MIN) return { ok: false, error: `reason: must be at least ${REASON_MIN} characters` };
  if (reason.length > REASON_MAX) return { ok: false, error: `reason: must be at most ${REASON_MAX} characters` };
  if (hasControlChars(reason)) return { ok: false, error: `reason: ${CONTROL_CHARS_MESSAGE}` };
  return { ok: true, reason };
};

// Why an event cannot be recalled right now, or null when it can. Recall is final, so it is only for a PUBLISHED event
// that has not started. An event of another org is "not found" (the URL's org must own it).
export const recallBlocker = (ev: Item | undefined, orgId: string, now: string): { status: 404 | 409; error: string } | null => {
  if (!ev || ev.orgId !== orgId) return { status: 404, error: "Event not found" };
  if (ev.status === "draft") return { status: 409, error: "This event is a draft. Delete it instead of recalling it" };
  if (ev.status === "recalled") return { status: 409, error: "This event was already recalled" };
  if (ev.status !== "published") return { status: 409, error: "This event cannot be recalled" };
  if ((ev.startsAt as string) <= now) return { status: 409, error: "This event has already started and can no longer be recalled" };
  return null;
};

// The first phase of a recall: ONE conditional write on the event item, which is atomic by itself.
// The status goes from published to recalled, with who, when and why.
// The GSI2 keys are removed, so the event leaves the public list.
// The condition is the same rule recallBlocker checks: still published and not started. Every ticket claim carries a
// ConditionCheck that the event is still published, so a purchase racing with this write either commits before it, and is
// found when the tickets are processed, or is refused.
export const recallUpdateInput = (eventId: string, recalledBy: string, reason: string, now: string) => ({
  TableName: TABLE,
  Key: eventMetaKey(eventId),
  UpdateExpression:
    "SET #status = :recalled, #recalledAt = :now, #recalledBy = :by, #recallReason = :reason, #updatedAt = :now REMOVE #gsi2pk, #gsi2sk",
  ConditionExpression: "#status = :published AND #startsAt > :now",
  ExpressionAttributeNames: {
    "#status": "status",
    "#recalledAt": "recalledAt",
    "#recalledBy": "recalledBy",
    "#recallReason": "recallReason",
    "#updatedAt": "updatedAt",
    "#startsAt": "startsAt",
    "#gsi2pk": "GSI2PK",
    "#gsi2sk": "GSI2SK",
  },
  ExpressionAttributeValues: { ":recalled": "recalled", ":published": "published", ":now": now, ":by": recalledBy, ":reason": reason },
});

// How long the job item stays after the recall, in Unix seconds. DynamoDB's TTL removes it.
export const JOB_KEEP_DAYS = 30;

// Positions of the two items in the recall transaction.
export const RECALL_ITEM = { event: 0, job: 1 } as const;

// The first phase of a recall as ONE transaction, both items or neither.
// Item 0, the event: the conditional update above, recalled and off the public list.
// Item 1, the job: the item that asks for this event's tickets to be processed. Its insertion shows up in the table stream,
// which wakes the ticket processor, process-recall. It also records the processing, pending until done.
export const recallItems = (p: { eventId: string; orgId: string; recalledBy: string; reason: string; now: string }): TransactItem[] => [
  { Update: recallUpdateInput(p.eventId, p.recalledBy, p.reason, p.now) },
  {
    Put: {
      TableName: TABLE,
      Item: {
        ...recallJobKey(p.eventId),
        eventId: p.eventId,
        orgId: p.orgId,
        status: "pending",
        createdAt: p.now,
        ttl: Math.floor(Date.parse(p.now) / 1000) + JOB_KEEP_DAYS * 86_400,
      },
      ConditionExpression: "attribute_not_exists(PK)",
    },
  },
];
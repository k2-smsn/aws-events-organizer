import { BatchGetCommand, GetCommand, QueryCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../core/db";
import { json } from "../core/http";
import { mediaUrl } from "../images/media-url";
import { memberKey, MEMBER_PREFIX, orgMetaKey, userPk } from "../core/keys";
import { activeOrgIds, isActiveMember, TERM_PROJECTION } from "../membership/membership";
import { getOrgAccess } from "../orgs/org-access";
import { lowestPrice } from "./pricing";
import type { TierSummaryItem } from "./tier-rules";

// Shared pieces of the event list and view handlers (list-events, list-org-events, get-event).

// Bounds for the range queries of upcoming and past events on GSI1. ISO strings sort as text.
export const FAR_PAST = "0000-01-01T00:00:00.000Z";
export const FAR_FUTURE = "9999-12-31T23:59:59.999Z";

// Most query rounds one request may spend filling a page. A page can then come back short; the cursor continues.
const MAX_ROUNDS = 10;

type Item = Record<string, unknown>;

// The orgs where the caller is an active member. One GSI1 query (a student belongs to a handful of orgs), then one BatchGet of
// the fee and term of the orgs where they are approved (whether a member counts depends on those). GSI reads are eventually
// consistent: fine for list display; the detail view re-checks with consistent reads. An unprocessed key (rare) leaves that
// org out, so its member-only events are hidden from this one list.
export const loadActiveOrgIds = async (userId: string, now: string): Promise<Set<string>> => {
  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: "GSI1",
      KeyConditionExpression: "GSI1PK = :pk AND begins_with(GSI1SK, :prefix)",
      ExpressionAttributeValues: { ":pk": userPk(userId), ":prefix": MEMBER_PREFIX },
    })
  );
  const members = result.Items ?? [];
  const approvedOrgIds = [...new Set(members.filter((m) => m.status === "approved").map((m) => m.orgId as string))];
  if (approvedOrgIds.length === 0) return new Set();
  const orgs = await ddb.send(new BatchGetCommand({ RequestItems: { [TABLE]: { Keys: approvedOrgIds.map(orgMetaKey), ...TERM_PROJECTION } } }));
  const byId = new Map((orgs.Responses?.[TABLE] ?? []).map((o) => [o.orgId as string, o]));
  return activeOrgIds(members, byId, now);
};

export type PageOptions = {
  index: "GSI1" | "GSI2";
  keyCondition: string;
  values: Record<string, unknown>;
  forward: boolean;
  limit: number;
  startKey?: Record<string, string>;
  // Items for which this returns false are dropped (not visible to the caller). It may also be a promise of that test, so
  // the first query runs while the test is still being worked out, such as the caller's memberships.
  keep: ((item: Item) => boolean) | Promise<(item: Item) => boolean>;
};

// Reads one page of events from an index. Hidden events are dropped after the read, so a read page can shrink. Reading goes
// on, asking only for the missing number of items so it never reads past the page, until the page is full, the index ends,
// or MAX_ROUNDS is spent. nextKey is where the next page starts.
export const collectEvents = async (opts: PageOptions): Promise<{ items: Item[]; nextKey?: Record<string, unknown> }> => {
  const items: Item[] = [];
  let key: Record<string, unknown> | undefined = opts.startKey;
  for (let round = 0; round < MAX_ROUNDS && items.length < opts.limit; round++) {
    const res = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: opts.index,
        KeyConditionExpression: opts.keyCondition,
        ExpressionAttributeValues: opts.values,
        ScanIndexForward: opts.forward,
        Limit: opts.limit - items.length,
        ExclusiveStartKey: key,
      })
    );
    const keep = await opts.keep;
    for (const item of res.Items ?? []) if (keep(item)) items.push(item);
    key = res.LastEvaluatedKey;
    if (!key) break;
  }
  return { items, nextKey: key };
};

// A cursor that DynamoDB refuses, for example one that points into another partition, is the client's mistake: 400, not 500.
export const isBadCursor = (err: unknown): boolean => (err as { name?: string })?.name === "ValidationException";
export const badCursorResponse = () => json(400, { error: "cursor: invalid" });

// Org names for the cards of one page: one BatchGet of the distinct org META items.
// An unprocessed key (rare) simply leaves that name null.
export const loadOrgNames = async (orgIds: string[]): Promise<Map<string, string>> => {
  const unique = [...new Set(orgIds)];
  const names = new Map<string, string>();
  if (unique.length === 0) return names;
  const res = await ddb.send(
    new BatchGetCommand({
      RequestItems: {
        [TABLE]: { Keys: unique.map(orgMetaKey), ProjectionExpression: "orgId, #n", ExpressionAttributeNames: { "#n": "name" } },
      },
    })
  );
  for (const org of res.Responses?.[TABLE] ?? []) names.set(org.orgId as string, org.name as string);
  return names;
};

// What one viewer is to one org, for the detail view and the org list.
// isMember: an active member, see isActiveMember in lib/membership/membership.ts, approved, the term running, joined it and,
// in an org with a fee, paid for it. Decides members only events and member prices.
// canManage: holds events.manage. The Director passes, the admin group does not.
export const getViewer = async (orgId: string, userId: string, now: string) => {
  const [access, member, org] = await Promise.all([
    getOrgAccess(orgId, userId),
    ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })),
    ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true, ...TERM_PROJECTION })),
  ]);
  return { isMember: isActiveMember(member.Item, org.Item, now), canManage: !!access?.permissions.includes("events.manage") };
};

// One event card of a list. Description and tiers are left for the detail view; the price comes from the
// stored tierSummary copy and the sold-out badge from the stored flag, so no tier item is read.
// coverUrl needs MEDIA_URL in the calling Lambda's environment.
export const toCard = (item: Item, orgName: string | null, isMember: boolean, now: string) => {
  const price = lowestPrice(item.visibility as "public" | "members" | "both", isMember, (item.tierSummary ?? []) as TierSummaryItem[], now);
  return {
    eventId: item.eventId as string,
    orgId: item.orgId as string,
    orgName,
    title: item.title as string,
    location: item.location as string,
    startsAt: item.startsAt as string,
    endsAt: item.endsAt as string,
    visibility: item.visibility as string,
    status: item.status as string,
    soldOut: item.soldOut === true,
    coverUrl: mediaUrl(item.coverKey),
    fromPriceCents: price?.fromPriceCents ?? null,
    earlyBirdActive: price?.earlyBirdActive ?? false,
  };
};
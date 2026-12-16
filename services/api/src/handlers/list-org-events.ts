import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE } from "../lib/core/db";
import { badCursorResponse, collectEvents, FAR_FUTURE, FAR_PAST, getViewer, isBadCursor, toCard } from "../lib/events/event-view";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { eventGsi1Sk, orgMetaKey, orgPk } from "../lib/core/keys";
import { encodeCursor, parseListQuery } from "../lib/core/paging";

const CURSOR_ATTRS = ["PK", "SK", "GSI1PK", "GSI1SK"];

// GET /orgs/{orgId}/events: one org's events, soonest first (?past=true: already started, latest first).
// Callers with events.manage in the org see every status (drafts and recalled included). Everyone else
// sees published events only, with members-only events hidden unless they are active members.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  const parsed = parseListQuery(event.queryStringParameters, CURSOR_ATTRS);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { limit, past, cursor } = parsed.query;

  const now = new Date().toISOString();
  const [org, viewer] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId) })),
    getViewer(orgId, userId, now),
  ]);
  if (!org.Item) return json(404, { error: "Org not found" });
  const orgName = org.Item.name as string;

  try {
    // GSI1 lists the org's events (all statuses) by start time: ORG#id / EVENT#startsAt.
    const page = await collectEvents({
      index: "GSI1",
      keyCondition: "GSI1PK = :pk AND GSI1SK BETWEEN :from AND :to",
      values: {
        ":pk": orgPk(orgId),
        ":from": eventGsi1Sk(past ? FAR_PAST : now),
        ":to": eventGsi1Sk(past ? now : FAR_FUTURE),
      },
      forward: !past,
      limit,
      startKey: cursor,
      keep: (item) => viewer.canManage || (item.status === "published" && (item.visibility !== "members" || viewer.isMember)),
    });

    return json(200, {
      orgId,
      orgName,
      canManage: viewer.canManage,
      events: page.items.map((i) => toCard(i, orgName, viewer.isMember, now)),
      nextCursor: page.nextKey ? encodeCursor(page.nextKey) : null,
    });
  } catch (err) {
    if (isBadCursor(err)) return badCursorResponse();
    throw err;
  }
};
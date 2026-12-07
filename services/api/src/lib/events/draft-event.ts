import { GetCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../core/db";
import type { Visibility } from "./event-model";
import { json } from "../core/http";
import { eventMetaKey, tierKey } from "../core/keys";
import type { TierPrices, TierSummaryItem } from "./tier-rules";

// Shared pieces of the four handlers (add-tier, replace-tier, delete-tier, set-visibility).

export const CHANGED = "The event changed while you were editing it. Reload it and try again.";

export type TransactItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

// What the handlers need from the stored event. updatedAt is the version stamp for the optimistic lock.
export type DraftEvent = {
  eventId: string;
  title: string; // for the activity log
  startsAt: string;
  visibility: Visibility;
  updatedAt: string;
  tiers: TierSummaryItem[];
};

export type DraftResult = { ok: true; draft: DraftEvent } | { ok: false; response: ReturnType<typeof json> };

// Consistent read of the event. Refuses (404/409) unless it belongs to the org in the URL and is a draft.
// Tiers can only change on a draft: a published event may already have holds or tickets on its tiers.
export const loadDraftEvent = async (orgId: string, eventId: string): Promise<DraftResult> => {
  const found = await ddb.send(new GetCommand({ TableName: TABLE, Key: eventMetaKey(eventId), ConsistentRead: true }));
  const stored = found.Item;
  if (!stored || stored.orgId !== orgId) return { ok: false, response: json(404, { error: "Event not found" }) };
  if (stored.status === "recalled") {
    return { ok: false, response: json(409, { error: "This event was recalled and can no longer be edited" }) };
  }
  if (stored.status !== "draft") {
    return {
      ok: false,
      response: json(409, {
        error:
          "Tiers and visibility can only be changed on a draft. Unpublish it first (possible only before any ticket is taken) or recall it.",
      }),
    };
  }
  return {
    ok: true,
    draft: {
      eventId,
      title: stored.title,
      startsAt: stored.startsAt,
      visibility: stored.visibility,
      updatedAt: stored.updatedAt,
      tiers: stored.tierSummary ?? [],
    },
  };
};

// The event item half of every tier change: store the new tierSummary copy, and the visibility when it changes, and move
// updatedAt. The condition is the optimistic lock. It fails if the event stopped being a draft or anything changed it since
// the read, an edit, a publish or another tier change, and that cancels the whole transaction.
export const eventTierUpdate = (
  draft: DraftEvent,
  tiers: TierSummaryItem[],
  now: string,
  visibility?: Visibility
): TransactItem => {
  const names: Record<string, string> = { "#status": "status", "#u": "updatedAt", "#ts": "tierSummary" };
  const values: Record<string, unknown> = { ":draft": "draft", ":seen": draft.updatedAt, ":now": now, ":ts": tiers };
  let set = "SET #ts = :ts, #u = :now";
  if (visibility) {
    names["#vis"] = "visibility";
    values[":vis"] = visibility;
    set += ", #vis = :vis";
  }
  return {
    Update: {
      TableName: TABLE,
      Key: eventMetaKey(draft.eventId),
      UpdateExpression: set,
      ConditionExpression: "#status = :draft AND #u = :seen",
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    },
  };
};

const PRICE_FIELDS = ["memberPriceCents", "nonMemberPriceCents", "earlyBird"] as const;

// The tier-item half of an edit. Sets every price field that is present in `prices` and REMOVES the ones that
// are absent (so a replace or a visibility change never leaves a stale price behind). `own` also sets name and
// capacity (replace-tier). attribute_exists(PK) stops UpdateItem from creating a missing tier by accident.
export const tierUpdate = (
  eventId: string,
  tierId: string,
  prices: TierPrices,
  now: string,
  own?: { name: string; capacity: number }
): TransactItem => {
  const names: Record<string, string> = { "#u": "updatedAt" };
  const values: Record<string, unknown> = { ":now": now };
  const sets = ["#u = :now"];
  const removes: string[] = [];
  if (own) {
    names["#name"] = "name";
    names["#capacity"] = "capacity";
    values[":name"] = own.name;
    values[":capacity"] = own.capacity;
    sets.push("#name = :name", "#capacity = :capacity");
  }
  for (const field of PRICE_FIELDS) {
    names[`#${field}`] = field;
    const value = prices[field];
    if (value === undefined) {
      removes.push(`#${field}`);
    } else {
      values[`:${field}`] = value;
      sets.push(`#${field} = :${field}`);
    }
  }
  return {
    Update: {
      TableName: TABLE,
      Key: tierKey(eventId, tierId),
      UpdateExpression: `SET ${sets.join(", ")}${removes.length ? ` REMOVE ${removes.join(", ")}` : ""}`,
      ConditionExpression: "attribute_exists(PK)",
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
    },
  };
};
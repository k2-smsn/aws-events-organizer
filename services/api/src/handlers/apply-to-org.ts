import { GetCommand, PutCommand } from "@aws-sdk/lib-dynamodb";
import { ACCOUNT_DELETED, isDeletedProfile } from "../lib/account/account-guard";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE, isConditionFailed } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { applicationWindow } from "../lib/membership/application-window";
import { memberKey, orgMetaKey, userProfileKey } from "../lib/core/keys";
import { applyPut, REAPPLY_STATUSES } from "../lib/membership/membership-items";

const ALREADY_MEMBER = "You already have a pending or approved membership for this org";

// A signed-in user applies to join an org, which creates a pending membership.
// Allowed again after a rejection or a removal, and only inside the org's application window. A new application keeps the
// link to the last fee paid (applyPut in lib/membership/membership-items.ts), so that fee can still be refunded.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const orgId = event.pathParameters?.orgId; // filled in by API Gateway from {orgId}

  if (!orgId) return json(400, { error: "orgId is required" });

  // Read the org, the caller's profile and their current membership item (if any) in parallel. The membership read is
  // consistent: the Put below is conditioned on exactly what it found.
  const [org, profile, current] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId) })),
    ddb.send(new GetCommand({ TableName: TABLE, Key: userProfileKey(userId) })),
    ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })),
  ]);

  // Where the org is in its application window (a missing date means that side is unbounded).
  const now = new Date().toISOString();
  const windowState = org.Item ? applicationWindow(org.Item, now) : "open";

  // A not-yet-open org is hidden from the list, so treat it exactly like a nonexistent org.
  if (!org.Item || org.Item.status !== "active" || windowState === "not-open-yet") {
    return json(404, { error: "Org not found" });
  }
  if (!profile.Item) {
    return json(400, { error: "Profile not found" });
  }
  // A deleted account whose old token still works cannot apply. The profile is read anyway, so no transaction is needed.
  if (isDeletedProfile(profile.Item)) return json(403, { error: ACCOUNT_DELETED });
  if (windowState === "closed") {
    return json(403, { error: "Applications are closed" });
  }

  // Only a rejected application or a removed member may apply again (the old item is replaced by this fresh pending one).
  const previous = current.Item;
  if (previous && !REAPPLY_STATUSES.includes(previous.status as string)) return json(409, { error: ALREADY_MEMBER });

  try {
    await ddb.send(new PutCommand(applyPut({ orgId, userId, name: profile.Item.name, email: profile.Item.email, now, ...(previous && { previous }) })));
  } catch (err) {
    // The membership changed since it was read: a double click made one, or a refund changed the old item in between.
    if (isConditionFailed(err)) return json(409, { error: previous ? "Your membership changed while applying; please reload" : ALREADY_MEMBER });
    throw err;
  }

  return json(201, { orgId, status: "pending", appliedAt: now });
};
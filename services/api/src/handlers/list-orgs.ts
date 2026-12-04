import { QueryCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { applicationWindow } from "../lib/application-window";
import { mediaUrl } from "../lib/image-upload";
import { MEMBER_PREFIX, ORGS_PK, userPk } from "../lib/keys";
import { feeOf } from "../lib/membership-fee";

// Lists orgs. Any signed-in user may call this; the authorizer already verified the token.
// An org whose application window has not opened yet is visible only to admins and to
// people who hold a role in it (its Director or a custom-role holder).
export const handler = async (event: ApiEvent) => {
  const { userId, groups } = getCaller(event);
  const isAdmin = groups.includes("admin");

  // Query the GSI2 partition ORGS_PK. Results come back sorted by GSI2SK (lowercase name).
  const result = await ddb.send(
    new QueryCommand({
      TableName: TABLE,
      IndexName: "GSI2",
      KeyConditionExpression: "GSI2PK = :pk",
      ExpressionAttributeValues: { ":pk": ORGS_PK },
    })
  );
  const items = result.Items ?? [];

  const now = new Date().toISOString();
  const notYetOpen = (o: Record<string, unknown>) => applicationWindow(o, now) === "not-open-yet";

  // Orgs where the caller holds a role. Only looked up when it can change the result:
  // a non-admin and at least one hidden-by-window org in the list.
  let roleOrgIds = new Set<string>();
  if (!isAdmin && items.some(notYetOpen)) {
    const mine = await ddb.send(
      new QueryCommand({
        TableName: TABLE,
        IndexName: "GSI1",
        KeyConditionExpression: "GSI1PK = :pk AND begins_with(GSI1SK, :prefix)",
        ExpressionAttributeValues: { ":pk": userPk(userId), ":prefix": MEMBER_PREFIX },
      })
    );
    roleOrgIds = new Set(
      (mine.Items ?? []).filter((m) => m.status === "approved" && m.roleId).map((m) => m.orgId as string)
    );
  }

  const visible = items.filter((o) => isAdmin || !notYetOpen(o) || roleOrgIds.has(o.orgId));

  // Return only the fields the client needs, not internal keys.
  // Orgs created before application windows existed have no dates, so default to null.
  const orgs = visible.map((o) => ({
    orgId: o.orgId,
    name: o.name,
    description: o.description,
    status: o.status,
    applicationsOpenAt: o.applicationsOpenAt ?? null,
    applicationsCloseAt: o.applicationsCloseAt ?? null,
    membershipFeeCents: feeOf(o) || null,
    membershipExpiresAt: o.membershipExpiresAt ?? null,
    logoUrl: mediaUrl(o.logoKey),
  }));

  return json(200, { orgs });
};
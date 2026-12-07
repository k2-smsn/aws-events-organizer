import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE } from "../core/db";
import { json } from "../core/http";
import { memberKey, orgMetaKey, roleKey } from "../core/keys";
import { isOrgInactive, ORG_INACTIVE_ERROR } from "./org-status";
import { DIRECTOR_ROLE_ID, resolvePermissions, type Permission } from "./permissions";

export type OrgAccess = {
  approved: boolean; // true only for an approved membership
  roleId: string | null; // "director", a custom role id, or null
  isDirector: boolean;
  permissions: Permission[]; // everything this member may do in the org
  name?: string; // the name on their membership, for the activity log (absent if the item has none)
};

// Works out what a user may do in one org. At most two single-item reads:
//   1. the user's membership item (ORG#id / MEMBER#userId)
//   2. their custom role item (ORG#id / ROLE#roleId), only if they hold one
// Returns null if the user has no membership at all.
// Global Cognito groups are deliberately NOT an input: the admin group gets no org access from this.
export const getOrgAccess = async (orgId: string, userId: string): Promise<OrgAccess | null> => {
  // ConsistentRead returns the latest write, so an approval, promotion or demotion takes effect immediately.
  const member = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: memberKey(orgId, userId),
      ConsistentRead: true,
    })
  );
  if (!member.Item) return null;

  // Pending, rejected or removed members have no org permissions, whatever their roleId says.
  if (member.Item.status !== "approved") {
    return { approved: false, roleId: null, isDirector: false, permissions: [] };
  }

  const roleId: string | null = member.Item.roleId ?? null;
  const name = typeof member.Item.name === "string" ? { name: member.Item.name } : {};

  // The Director is built in: all permissions, no role item to read.
  if (roleId === DIRECTOR_ROLE_ID) {
    return { approved: true, roleId, isDirector: true, permissions: resolvePermissions(roleId, undefined), ...name };
  }

  if (!roleId) {
    return { approved: true, roleId: null, isDirector: false, permissions: [], ...name };
  }

  const role = await ddb.send(
    new GetCommand({
      TableName: TABLE,
      Key: roleKey(orgId, roleId),
      ConsistentRead: true,
    })
  );

  // A missing role item (deleted role) or unknown permission strings simply grant nothing.
  return { approved: true, roleId, isDirector: false, permissions: resolvePermissions(roleId, role.Item?.permissions), ...name };
};

// The check every protected org endpoint calls.
//   need = a permission from the fixed list -> Director or a role holding it
//   need = a list of permissions -> Director or a role holding AT LEAST ONE of them
//   need = "director" -> the Director only (role and promotion management)
// On failure it returns a ready-made 403 response for the handler to return.
// An inactive org (12d, lib/org-status.ts) is frozen: after the permission check passes, the answer is 409 "This org is
// inactive". The org's status is read in parallel with the membership, so the check costs no extra wait, and no officer
// action can forget it. The few actions still allowed while inactive (reads, check-in at the door, refunding a member's fee)
// pass { whileInactive: true } and skip the read.
export const requireOrgAccess = async (
  orgId: string,
  userId: string,
  need: Permission | readonly Permission[] | "director",
  opts: { whileInactive?: boolean } = {}
) => {
  const [access, org] = await Promise.all([
    getOrgAccess(orgId, userId),
    opts.whileInactive
      ? Promise.resolve(null)
      : ddb.send(
          new GetCommand({
            TableName: TABLE,
            Key: orgMetaKey(orgId),
            ConsistentRead: true,
            ProjectionExpression: "#status",
            ExpressionAttributeNames: { "#status": "status" },
          })
        ),
  ]);

  let allowed = false;
  if (access !== null && access.approved) {
    if (need === "director") allowed = access.isDirector;
    else if (typeof need === "string") allowed = access.permissions.includes(need);
    else allowed = need.some((p) => access.permissions.includes(p));
  }

  if (!allowed) return { ok: false as const, response: json(403, { error: "Forbidden" }) };
  if (isOrgInactive(org?.Item)) return { ok: false as const, response: json(409, { error: ORG_INACTIVE_ERROR }) };
  return { ok: true as const, access: access as OrgAccess };
};
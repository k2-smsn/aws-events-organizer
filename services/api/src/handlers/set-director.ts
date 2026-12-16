import { AdminGetUserCommand, CognitoIdentityProviderClient } from "@aws-sdk/client-cognito-identity-provider";
import { GetCommand, TransactWriteCommand, type TransactWriteCommandInput } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { logItem } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, TABLE, isTransactionCanceled } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { memberGsi1, memberKey, orgMetaKey, userProfileKey } from "../lib/core/keys";
import { DIRECTOR_ROLE_ID } from "../lib/orgs/permissions";
import { readUserName } from "../lib/account/user-name";
import { parseBody } from "../lib/core/validate";

// Created outside the handler so warm invocations reuse it.
const cognito = new CognitoIdentityProviderClient({});
const USER_POOL_ID = process.env.USER_POOL_ID as string; // set by Terraform

const bodySchema = z.object({
  email: z.string().trim().toLowerCase().email("must be a valid email"),
});

// Admin assigns (or reassigns) an org's single Director, identified by the user's email.
// The Director's membership is created already approved. A previous Director stays an
// approved member but loses the role. All of it happens in one all-or-nothing transaction.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: adminId, groups } = getCaller(event);

  // Admin's only org-level power: creating orgs and choosing their Director.
  if (!groups.includes("admin")) {
    return json(403, { error: "Admin only" });
  }

  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  const parsed = parseBody(event.body, bodySchema);
  if (!parsed.ok) return json(400, { error: parsed.error });
  const { email } = parsed.data;

  // 1. The org must exist. Remember its current Director (none for a new org).
  const org = await ddb.send(
    new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true })
  );
  if (!org.Item) return json(404, { error: "Org not found" });
  const currentDirectorId: string | null = org.Item.directorId ?? null;

  // Look the user up in Cognito by email, because the pool uses the email as the username.
  // The sub attribute is the same id the USER#<id> keys use.
  let targetId: string | undefined;
  try {
    const user = await cognito.send(new AdminGetUserCommand({ UserPoolId: USER_POOL_ID, Username: email }));
    targetId = user.UserAttributes?.find((a) => a.Name === "sub")?.Value;
  } catch (err) {
    if (err instanceof Error && err.name === "UserNotFoundException") {
      return json(404, { error: "No user with that email" });
    }
    throw err;
  }
  if (!targetId) throw new Error("Cognito user has no sub attribute");

  // 3. The membership item copies the user's name and email from their profile.
  const profile = await ddb.send(new GetCommand({ TableName: TABLE, Key: userProfileKey(targetId) }));
  if (!profile.Item) return json(400, { error: "That user has no profile" });

  // Already the Director: nothing to change.
  if (currentDirectorId === targetId) {
    return json(200, { orgId, directorId: targetId, email, changed: false });
  }

  const now = new Date().toISOString();
  const items: NonNullable<TransactWriteCommandInput["TransactItems"]> = [];

  // a) Org item: point directorId at the new person.
  //    The condition says "the Director is still the one we read", so two admins cannot race.
  items.push({
    Update: {
      TableName: TABLE,
      Key: orgMetaKey(orgId),
      UpdateExpression: "SET directorId = :new",
      ConditionExpression: currentDirectorId
        ? "attribute_exists(PK) AND directorId = :current"
        : "attribute_exists(PK) AND attribute_not_exists(directorId)",
      ExpressionAttributeValues: currentDirectorId
        ? { ":new": targetId, ":current": currentDirectorId }
        : { ":new": targetId },
    },
  });

  // b) Previous Director: stays an approved member, loses the role.
  if (currentDirectorId) {
    items.push({
      Update: {
        TableName: TABLE,
        Key: memberKey(orgId, currentDirectorId),
        UpdateExpression: "REMOVE roleId",
        ConditionExpression: "roleId = :director",
        ExpressionAttributeValues: { ":director": DIRECTOR_ROLE_ID },
      },
    });
  }

  // c) New Director's membership. UpdateItem creates the item if it does not exist and
  //    updates it if it does (replacing any pending/rejected status or custom role).
  //    "name" and "status" are reserved words, so they are aliased as #n and #s.
  const gsi1 = memberGsi1(targetId, orgId);
  items.push({
    Update: {
      TableName: TABLE,
      Key: memberKey(orgId, targetId),
      UpdateExpression:
        "SET GSI1PK = :g1pk, GSI1SK = :g1sk, orgId = :orgId, userId = :uid, #n = :name, email = :email, " +
        "#s = :approved, roleId = :director, decidedAt = :now, decidedBy = :by, " +
        "appliedAt = if_not_exists(appliedAt, :now)",
      ExpressionAttributeNames: { "#n": "name", "#s": "status" },
      ExpressionAttributeValues: {
        ":g1pk": gsi1.GSI1PK,
        ":g1sk": gsi1.GSI1SK,
        ":orgId": orgId,
        ":uid": targetId,
        ":name": profile.Item.name,
        ":email": profile.Item.email,
        ":approved": "approved",
        ":director": DIRECTOR_ROLE_ID,
        ":now": now,
        ":by": adminId,
      },
    },
  });

  // d) The activity log: which admin made whom the Director, and who it was before.
  const adminName = await readUserName(adminId); // best effort
  items.push(
    logItem({
      orgId,
      action: "org.director_set",
      actor: { id: adminId, ...(adminName && { name: adminName }) },
      now,
      target: { userId: targetId, name: profile.Item.name as string },
      changes: [{ field: "directorId", from: currentDirectorId, to: targetId }],
    })
  );

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: items }));
  } catch (err) {
    // A condition failed, so nothing was written, for example because another admin changed the Director first.
    if (isTransactionCanceled(err)) return json(409, { error: "The Director changed while updating; please try again" });
    throw err;
  }

  return json(200, { orgId, directorId: targetId, email, previousDirectorId: currentDirectorId, changed: true });
};
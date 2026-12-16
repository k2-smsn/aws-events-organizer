import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { memberKey, orgMetaKey } from "../lib/core/keys";
import { renewRefusal } from "../lib/membership/membership";
import { renewItems } from "../lib/membership/membership-items";

// POST /orgs/{orgId}/membership/renew: the caller rejoins the org's new FREE term. Nobody is carried into a new term, so a
// member of the last one clicks Renew. In a term with a fee, paying does the same, see start-membership-checkout. No body.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  // Consistent reads: the answer decides who may join.
  const [member, org] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })),
    ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true })),
  ]);
  const now = new Date().toISOString();
  const refusal = renewRefusal(member.Item, org.Item, now);
  if (refusal) return json(refusal.status, { error: refusal.error });

  const termId = org.Item!.termId as string;
  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: renewItems({ orgId, userId, termId, now }) }));
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
    // Something changed since the reads (the term, the fee, the member, or a double click): the client reloads and sees why.
    return json(409, { error: "Your membership or the org's term changed. Please reload" });
  }
  return json(200, { orgId, termId, membershipEndsAt: org.Item!.membershipExpiresAt as string });
};

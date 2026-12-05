import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, orgActor } from "../lib/activity-log";
import { getCaller, type ApiEvent } from "../lib/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/db";
import { json } from "../lib/http";
import { memberKey } from "../lib/keys";
import { membershipRefundItems } from "../lib/membership-items";
import { requireOrgAccess } from "../lib/org-access";
import { enqueueRefunds } from "../lib/refund-queue";

// POST /orgs/{orgId}/members/{userId}/refund: an officer (members.review) refunds a member's LAST membership fee in full. The
// payment is flagged for a refund and queued; the membership ends when PayMongo accepts the refund (refund-run.ts), not now.
// A fee can be refunded once. The global admin group gets no access here.
export const handler = async (event: ApiEvent) => {
  const { userId: callerId } = getCaller(event);
  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  // Allowed while the org is inactive (12d): it is the only way to give a member's fee back.
  const access = await requireOrgAccess(orgId, callerId, "members.review", { whileInactive: true });
  if (!access.ok) return access.response;

  const member = (await ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true }))).Item;
  if (!member) return json(404, { error: "Member not found" });
  const paymentId = member.lastPaymentId as string | undefined;
  if (!paymentId) return json(409, { error: "This member has no membership fee to refund" });
  if (member.refundRequestedAt) return json(409, { error: "A refund of this fee was already requested" });

  try {
    const now = new Date().toISOString();
    const log = logItem({
      orgId,
      action: "member.fee_refund_requested",
      actor: orgActor(callerId, access.access),
      now,
      target: { userId, ...(typeof member.name === "string" && { name: member.name }) },
      details: { paymentId },
    });
    await ddb.send(new TransactWriteCommand({ TransactItems: [...membershipRefundItems({ orgId, userId, paymentId, now }), log] }));
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
    return json(409, { error: "This fee can no longer be refunded (it changed or was already refunded). Please reload" });
  }

  // Fast path: queue it now. If this fails the payment is still flagged, and the sweeper queues it within minutes.
  try {
    await enqueueRefunds(process.env.REFUND_QUEUE_URL as string, [paymentId]);
  } catch (err) {
    console.error("could not queue the refund, the sweeper will", paymentId, err);
  }
  return json(200, { orgId, userId, status: "refund_requested" });
};

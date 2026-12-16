import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { logItem, orgActor } from "../lib/orgs/activity-log";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { cancellationCodes, ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { removalRefundsFee } from "../lib/membership/fee-refund";
import { memberKey, paymentKey } from "../lib/core/keys";
import { REMOVE_ITEM, removeMemberItems } from "../lib/membership/membership-items";
import { readOrgName } from "../lib/orgs/org-name";
import { requireOrgAccess } from "../lib/orgs/org-access";
import { DIRECTOR_ROLE_ID } from "../lib/orgs/permissions";
import { enqueueRefunds } from "../lib/payments/refund-queue";

// DELETE /orgs/{orgId}/members/{userId}: an officer removes an approved member.
// members.review removes a plain member. Only the Director removes a member who holds a custom role. Nobody removes the Director.
// The item stays as the record, with status removed, removedAt and removedBy, and the role taken away. The student may apply again.
// A member removed inside the 28 day refund window of their last fee, see lib/membership/fee-refund.ts, gets the fee back in
// full in the same transaction. After the window there is no refund. Tickets are kept.
// The student's note and the activity log entry are written in the same transaction as the removal.
// The global admin group gets no access here.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId: callerId } = getCaller(event);
  const { orgId, userId } = event.pathParameters ?? {};
  if (!orgId || !userId) return json(400, { error: "orgId and userId are required" });

  const access = await requireOrgAccess(orgId, callerId, "members.review");
  if (!access.ok) return access.response;

  // The member (consistent: the write re-checks the role read here) and the org's name for the note (best effort).
  const [found, orgName] = await Promise.all([
    ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })),
    readOrgName(orgId),
  ]);
  const member = found.Item;
  if (!member) return json(404, { error: "Member not found" });
  if (member.roleId === DIRECTOR_ROLE_ID) return json(409, { error: "The Director cannot be removed" });
  if (member.status !== "approved") return json(409, { error: "Only approved members can be removed" });
  const roleId = typeof member.roleId === "string" ? member.roleId : null;
  if (roleId && !access.access.isDirector) return json(403, { error: "Only the Director can remove a member who holds a role" });

  const now = new Date().toISOString();
  // The member's last fee: refunded by the removal while its window is open.
  const paymentId = typeof member.lastPaymentId === "string" ? member.lastPaymentId : undefined;
  const payment = paymentId ? (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(paymentId), ConsistentRead: true }))).Item : undefined;
  const refund = payment && removalRefundsFee(member, payment, now) ? { paymentId: paymentId as string, amountCents: payment.amountCents as number } : undefined;

  try {
    await ddb.send(
      new TransactWriteCommand({
        TransactItems: [
          ...removeMemberItems({ orgId, userId, roleId, by: callerId, now, ...(orgName && { orgName }), ...(refund && { refund }) }),
          logItem({
            orgId,
            action: "member.removed",
            actor: orgActor(callerId, access.access),
            now,
            target: { userId, ...(typeof member.name === "string" && { name: member.name }) },
            ...((roleId || refund) && { details: { ...(roleId && { roleId }), ...(refund && { refundedPaymentId: refund.paymentId, refundCents: refund.amountCents }) } }),
          }),
        ],
      })
    );
  } catch (err) {
    const codes = isTransactionCanceled(err) ? cancellationCodes(err) : [];
    if (codes[REMOVE_ITEM.member] === "ConditionalCheckFailed" || codes[REMOVE_ITEM.payment] === "ConditionalCheckFailed") {
      return json(409, { error: "The member changed while removing; please reload" });
    }
    throw err;
  }

  // Fast path: queue the refund now. If this fails the payment is still flagged, and the sweeper queues it within minutes.
  if (refund) {
    try {
      await enqueueRefunds(process.env.REFUND_QUEUE_URL as string, [refund.paymentId]);
    } catch (err) {
      console.error("could not queue the refund, the sweeper will", refund.paymentId, err);
    }
  }
  return json(200, { orgId, userId, status: "removed", feeRefunded: refund !== undefined });
};

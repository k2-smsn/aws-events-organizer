import { GetCommand, TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { ddb, isTransactionCanceled, TABLE } from "../lib/core/db";
import { selfRefundRefusal } from "../lib/membership/fee-refund";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { memberKey, paymentKey } from "../lib/core/keys";
import { selfRefundItems } from "../lib/membership/membership-items";
import { enqueueRefunds } from "../lib/payments/refund-queue";

// POST /orgs/{orgId}/membership/refund: a member takes their LAST membership fee back, in full and without asking anyone,
// inside its refund window, 28 days after paying and at most until the term ends, see lib/membership/fee-refund.ts. The paid
// membership ends at once. The money goes back through the refund queue, and PayMongo's acceptance finishes it, see
// refund-run.ts. Allowed in an inactive org too, because the money is the student's while the window is open. A student
// action, so not in the org's activity log.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const { orgId } = event.pathParameters ?? {};
  if (!orgId) return json(400, { error: "orgId is required" });

  const member = (await ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true }))).Item;
  const paymentId = typeof member?.lastPaymentId === "string" ? member.lastPaymentId : undefined;
  const payment = paymentId ? (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(paymentId), ConsistentRead: true }))).Item : undefined;

  const now = new Date().toISOString();
  const refused = selfRefundRefusal(member, payment, now);
  if (refused) return json(refused.status, { error: refused.error });

  try {
    await ddb.send(new TransactWriteCommand({ TransactItems: selfRefundItems({ orgId, userId, paymentId: paymentId as string, now }) }));
  } catch (err) {
    if (!isTransactionCanceled(err)) throw err;
    return json(409, { error: "This fee can no longer be refunded (it changed, or its refund window has just ended). Please reload" });
  }

  // Fast path: queue it now. If this fails the payment is still flagged, and the sweeper queues it within minutes.
  try {
    await enqueueRefunds(process.env.REFUND_QUEUE_URL as string, [paymentId as string]);
  } catch (err) {
    console.error("could not queue the refund, the sweeper will", paymentId, err);
  }
  return json(200, { orgId, status: "refund_requested", amountCents: payment?.amountCents });
};

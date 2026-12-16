import { GetCommand } from "@aws-sdk/lib-dynamodb";
import { getCaller, type ApiEvent } from "../lib/core/auth";
import { prepareCheckout } from "../lib/payments/checkout-prepare";
import { CHECKOUT_UNAVAILABLE, openCheckoutPage } from "../lib/payments/checkout-session";
import { ddb, TABLE } from "../lib/core/db";
import { json } from "../lib/core/http";
import { pathIdsError } from "../lib/core/path-ids";
import { memberKey, orgMetaKey, paymentKey } from "../lib/core/keys";
import { feeOf } from "../lib/membership/membership";
import { planMembershipCheckout } from "../lib/membership/membership-fee";
import { startMembershipPaymentItems } from "../lib/membership/membership-items";
import { returnOrigin, returnUrls } from "../lib/payments/payment-rules";

type Item = Record<string, unknown>;

// POST /orgs/{orgId}/membership/checkout: an APPROVED member pays the org's membership fee, or renews it for the current
// term. Answers checkoutUrl, and the browser then goes to PayMongo's hosted page. The amount and the term end are the org's
// own settings, never taken from the client. Calling it again returns the same page. The membership is only paid up when
// the signed webhook says so, see paymongo-webhook.ts.
export const handler = async (event: ApiEvent) => {
  const badPath = pathIdsError(event.pathParameters);
  if (badPath) return badPath;
  const { userId } = getCaller(event);
  const orgId = event.pathParameters?.orgId;
  if (!orgId) return json(400, { error: "orgId is required" });

  const load = async () => {
    const [memberRes, orgRes] = await Promise.all([
      ddb.send(new GetCommand({ TableName: TABLE, Key: memberKey(orgId, userId), ConsistentRead: true })),
      ddb.send(new GetCommand({ TableName: TABLE, Key: orgMetaKey(orgId), ConsistentRead: true })),
    ]);
    const pending = memberRes.Item?.pendingPaymentId as string | undefined;
    const payment = pending ? (await ddb.send(new GetCommand({ TableName: TABLE, Key: paymentKey(pending), ConsistentRead: true }))).Item : undefined;
    return { member: memberRes.Item, org: orgRes.Item, payment };
  };

  const prepared = await prepareCheckout({
    load,
    plan: (s, now) => planMembershipCheckout(s.member, s.org, s.payment, now),
    reuseResponse: (_s, checkoutUrl) => json(200, { checkoutUrl }),
    // Reached only when planMembershipCheckout saw an approved member and an org with a fee and a running term.
    startItems: (s, paymentId, now) => {
      const org = s.org as Item;
      return startMembershipPaymentItems({
        paymentId,
        orgId,
        userId,
        amountCents: feeOf(org),
        termId: org.termId as string,
        termEndsAt: org.membershipExpiresAt as string,
        now,
      });
    },
    limit: { userId, scope: { kind: "org", orgId } },
  });
  if ("response" in prepared) return prepared.response;

  const { paymentId, state } = prepared;
  const org = state.org as Item;
  const origin = returnOrigin(event.headers?.origin, process.env.WEB_URL as string);
  const { successUrl, cancelUrl } = returnUrls(origin, "/orgs");

  const checkoutUrl = await openCheckoutPage(paymentId, {
    itemName: `${org.name as string} membership`,
    amountCents: feeOf(org),
    paymentId,
    metadata: { orgId, userId },
    successUrl,
    cancelUrl,
  });
  return checkoutUrl ? json(200, { checkoutUrl }) : json(502, { error: CHECKOUT_UNAVAILABLE });
};

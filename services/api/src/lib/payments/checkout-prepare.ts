import { randomUUID } from "node:crypto";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { cancellationCodes, ddb, isTransactionCanceled } from "../core/db";
import type { TransactItem } from "../core/ddb-types";
import { json } from "../core/http";
import { paymentLimitError, paymentLimitUpdate, type PaymentLimitScope } from "./payment-limit";
import type { CheckoutPlan } from "./payment-rules";

const MAX_ATTEMPTS = 4;

// Either an answer to send right away, or a payment (new or resumed) that still needs a PayMongo page.
export type Prepared<State> = { response: ReturnType<typeof json> } | { paymentId: string; state: State };

// Finds or creates the payment a student is about to pay, for any kind of payment (a held ticket, a membership fee). The
// caller says how to read the current state, how to decide (planCheckout / planMembershipCheckout), what to answer when the
// page already exists, and which transaction creates the payment and links it to what it pays for. That transaction is what
// makes a double click harmless: it succeeds once, and the second click finds the first one's page.
// The same transaction counts the start on the student's daily counter (lib/payment-limit.ts, its LAST item). When the
// counter refuses, it still reads again once: a double click then gets the first click's page, and only a real new start
// gets the 429 (a day's count never goes down, so a start after a refusal would be refused again).
export const prepareCheckout = async <State>(p: {
  load: () => Promise<State>;
  plan: (state: State, now: string) => CheckoutPlan;
  reuseResponse: (state: State, checkoutUrl: string) => ReturnType<typeof json>;
  startItems: (state: State, paymentId: string, now: string) => TransactItem[];
  limit: { userId: string; scope: PaymentLimitScope };
}): Promise<Prepared<State>> => {
  const limited = json(429, { error: paymentLimitError(p.limit.scope) });
  let overLimit = false;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const now = new Date().toISOString();
    const state = await p.load();
    const plan = p.plan(state, now);
    if (plan.action === "refuse") return { response: json(plan.status, { error: plan.error }) };
    if (plan.action === "reuse") return { response: p.reuseResponse(state, plan.checkoutUrl) };
    if (plan.action === "resume") return { paymentId: plan.paymentId, state };
    if (overLimit) return { response: limited };

    const paymentId = randomUUID();
    const items = [...p.startItems(state, paymentId, now), paymentLimitUpdate({ ...p.limit, now })];
    try {
      await ddb.send(new TransactWriteCommand({ TransactItems: items }));
      return { paymentId, state };
    } catch (err) {
      // What it pays for changed (a double click linked a payment first, or the hold ended), or today's starts are used
      // up: read again and decide again.
      if (!isTransactionCanceled(err)) throw err;
      if (cancellationCodes(err)[items.length - 1] === "ConditionalCheckFailed") overLimit = true;
    }
  }
  return { response: overLimit ? limited : json(503, { error: "Please try again." }) };
};

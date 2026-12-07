import { UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, isConditionFailed } from "../core/db";
import { sessionSavedUpdate } from "./payment-items";
import { createCheckoutSession, type CheckoutInput } from "./paymongo-api";
import { getSecret } from "../core/secrets";

// What the student sees when PayMongo could not be asked for a page (never PayMongo's own answer).
export const CHECKOUT_UNAVAILABLE = "Could not start the payment. Please try again in a moment.";

// Asks PayMongo for the hosted checkout page of a payment and remembers its address on the payment, so a second click returns
// the same page. Shared by every kind of payment (tickets, membership fees). Returns the address, or null when PayMongo could
// not be reached or refused: the payment stays pending, so the next click tries again.
export const openCheckoutPage = async (paymentId: string, input: CheckoutInput): Promise<string | null> => {
  let page: { sessionId: string; checkoutUrl: string };
  try {
    const secretKey = await getSecret(process.env.PAYMONGO_SECRET_KEY_PARAM as string);
    page = await createCheckoutSession(secretKey, input);
  } catch (err) {
    console.error("checkout failed", err instanceof Error ? err.message : err);
    return null;
  }
  try {
    await ddb.send(new UpdateCommand(sessionSavedUpdate({ paymentId, sessionId: page.sessionId, checkoutUrl: page.checkoutUrl, now: new Date().toISOString() })));
  } catch (err) {
    // The student can still pay on the page. The webhook settles it by reference_number alone.
    if (!isConditionFailed(err)) console.error("could not save the checkout page", err);
  }
  return page.checkoutUrl;
};

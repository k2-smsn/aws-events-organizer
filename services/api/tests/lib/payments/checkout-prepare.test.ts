import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { prepareCheckout } from "../../../src/lib/payments/checkout-prepare";
import { json } from "../../../src/lib/core/http";
import type { CheckoutPlan } from "../../../src/lib/payments/payment-rules";

// codes: one per transaction item (the payment, then the daily counter added by prepareCheckout).
const canceled = (codes = ["ConditionalCheckFailed", "None"]) =>
  Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const overLimit = () => canceled(["None", "ConditionalCheckFailed"]);
const LIMITED = json(429, { error: "You can start at most 2 payments for this event per day. Try again tomorrow." });

// One tiny kind of payment: the state is just a counter of how many times it was read.
const prepare = (plans: CheckoutPlan[]) => {
  let reads = 0;
  const startItems = vi.fn(() => [{ Put: { TableName: "t", Item: { PK: "PAYMENT#x", SK: "META" } } }]);
  const run = prepareCheckout({
    load: async () => ++reads,
    plan: (state) => plans[state - 1] ?? plans[plans.length - 1]!,
    reuseResponse: (_state, checkoutUrl) => json(200, { checkoutUrl }),
    startItems,
    limit: { userId: "ana", scope: { kind: "event", eventId: "e1" } },
  });
  return { run, startItems, reads: () => reads };
};

beforeEach(() => send.mockReset());

describe("prepareCheckout", () => {
  it("a refused plan is the answer: nothing is written", async () => {
    const { run } = prepare([{ action: "refuse", status: 409, error: "nope" }]);
    const result = await run;
    expect(result).toEqual({ response: json(409, { error: "nope" }) });
    expect(send).not.toHaveBeenCalled();
  });

  it("a page that already exists is returned again, nothing is written", async () => {
    const result = await prepare([{ action: "reuse", paymentId: "p1", checkoutUrl: "https://c/1" }]).run;
    expect(result).toEqual({ response: json(200, { checkoutUrl: "https://c/1" }) });
    expect(send).not.toHaveBeenCalled();
  });

  it("a payment that exists without a page is resumed with the same id", async () => {
    const result = await prepare([{ action: "resume", paymentId: "p1" }]).run;
    expect(result).toEqual({ paymentId: "p1", state: 1 });
    expect(send).not.toHaveBeenCalled();
  });

  it("a first click writes the payment in one transaction and returns its new id", async () => {
    send.mockResolvedValueOnce({});
    const { run, startItems } = prepare([{ action: "create" }]);
    const result = await run;
    expect(result).toMatchObject({ state: 1 });
    expect((result as { paymentId: string }).paymentId).toMatch(/^[0-9a-f-]{36}$/);
    expect(startItems).toHaveBeenCalledWith(1, (result as { paymentId: string }).paymentId, expect.any(String));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("when the transaction is cancelled (a double click got there first) it reads again and follows the new plan", async () => {
    send.mockRejectedValueOnce(canceled());
    const { run, reads } = prepare([{ action: "create" }, { action: "reuse", paymentId: "p9", checkoutUrl: "https://c/9" }]);
    expect(await run).toEqual({ response: json(200, { checkoutUrl: "https://c/9" }) });
    expect(reads()).toBe(2);
  });

  it("gives up with 503 after repeated conflicts", async () => {
    send.mockRejectedValueOnce(canceled()).mockRejectedValueOnce(canceled()).mockRejectedValueOnce(canceled()).mockRejectedValueOnce(canceled());
    const { run } = prepare([{ action: "create" }]);
    expect(await run).toEqual({ response: json(503, { error: "Please try again." }) });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("the start transaction ends with today's counter for this student and event", async () => {
    send.mockResolvedValueOnce({});
    await prepare([{ action: "create" }]).run;
    const items = send.mock.calls[0]![0].input.TransactItems;
    expect(items).toHaveLength(2);
    expect(items[1].Update.Key.PK).toBe("USER#ana");
    expect(items[1].Update.Key.SK).toMatch(/^PAYLIMIT#EVENT#e1#\d{4}-\d{2}-\d{2}$/);
  });

  it("a counter refusal answers 429 after one more read, with no second write", async () => {
    send.mockRejectedValueOnce(overLimit());
    const { run, reads } = prepare([{ action: "create" }]);
    expect(await run).toEqual({ response: LIMITED });
    expect(reads()).toBe(2);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("a counter refusal on a double click still gives the first click's page", async () => {
    send.mockRejectedValueOnce(canceled(["ConditionalCheckFailed", "ConditionalCheckFailed"]));
    const { run } = prepare([{ action: "create" }, { action: "reuse", paymentId: "p9", checkoutUrl: "https://c/9" }]);
    expect(await run).toEqual({ response: json(200, { checkoutUrl: "https://c/9" }) });
  });

  it("a counter refusal on the last attempt answers 429, not 503", async () => {
    send.mockRejectedValueOnce(canceled()).mockRejectedValueOnce(canceled()).mockRejectedValueOnce(canceled()).mockRejectedValueOnce(overLimit());
    expect(await prepare([{ action: "create" }]).run).toEqual({ response: LIMITED });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("the fee's counter is the org's, with the fee wording", async () => {
    // No start items here, so the counter is the only (first) item.
    send.mockRejectedValueOnce(canceled(["ConditionalCheckFailed"]));
    const run = prepareCheckout({
      load: async () => 1,
      plan: () => ({ action: "create" }),
      reuseResponse: (_s, checkoutUrl) => json(200, { checkoutUrl }),
      startItems: () => [],
      limit: { userId: "ana", scope: { kind: "org", orgId: "o1" } },
    });
    expect(await run).toEqual({ response: json(429, { error: "You can start at most 2 payments for this org's membership fee per day. Try again tomorrow." }) });
    expect(send.mock.calls[0]![0].input.TransactItems[0].Update.Key.SK).toMatch(/^PAYLIMIT#ORG#o1#/);
  });

  it("a real DynamoDB failure is thrown", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(prepare([{ action: "create" }]).run).rejects.toThrow("throttled");
  });
});

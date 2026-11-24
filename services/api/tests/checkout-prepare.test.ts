import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/db")>()),
  ddb: { send },
}));
import { prepareCheckout } from "../src/lib/checkout-prepare";
import { json } from "../src/lib/http";
import type { CheckoutPlan } from "../src/lib/payment-rules";

const canceled = () => Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: [{ Code: "ConditionalCheckFailed" }] });

// One tiny kind of payment: the state is just a counter of how many times it was read.
const prepare = (plans: CheckoutPlan[]) => {
  let reads = 0;
  const startItems = vi.fn(() => []);
  const run = prepareCheckout({
    load: async () => ++reads,
    plan: (state) => plans[state - 1] ?? plans[plans.length - 1]!,
    reuseResponse: (_state, checkoutUrl) => json(200, { checkoutUrl }),
    startItems,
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
    for (let i = 0; i < 4; i++) send.mockRejectedValueOnce(canceled());
    const { run } = prepare([{ action: "create" }]);
    expect(await run).toEqual({ response: json(503, { error: "Please try again." }) });
    expect(send).toHaveBeenCalledTimes(4);
  });

  it("a real DynamoDB failure is thrown", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(prepare([{ action: "create" }]).run).rejects.toThrow("throttled");
  });
});

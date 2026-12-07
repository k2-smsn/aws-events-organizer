import { beforeEach, describe, expect, it, vi } from "vitest";
import { unaliasedReserved } from "../../helpers/reserved-words";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { soldOutSyncInput, soldOutValue, syncSoldOut } from "../../../src/lib/events/sold-out";

const conditionFailed = () => Object.assign(new Error("x"), { name: "ConditionalCheckFailedException" });

beforeEach(() => send.mockReset());

describe("soldOutValue", () => {
  it("true only when every tier has sold == capacity", () => {
    expect(soldOutValue([{ sold: 2, capacity: 2 }, { sold: 5, capacity: 5 }])).toBe(true);
    expect(soldOutValue([{ sold: 2, capacity: 2 }, { sold: 4, capacity: 5 }])).toBe(false);
  });
  it("an event without tiers is not sold out", () => {
    expect(soldOutValue([])).toBe(false);
  });
});

describe("soldOutSyncInput", () => {
  it("sets the flag while the event is published, every name aliased", () => {
    const input = soldOutSyncInput("e1", false);
    expect(input.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(input.UpdateExpression).toBe("SET #soldOut = :flag");
    expect(input.ExpressionAttributeValues).toEqual({ ":flag": false, ":published": "published" });
    expect(unaliasedReserved(input.UpdateExpression)).toEqual([]);
    expect(unaliasedReserved(input.ConditionExpression)).toEqual([]);
  });
});

describe("syncSoldOut", () => {
  it("writes false when a tier has room after a cancellation", async () => {
    send.mockResolvedValueOnce({ Items: [{ sold: 1, capacity: 2 }] }).mockResolvedValueOnce({});
    await syncSoldOut("e1");
    expect(send.mock.calls[1][0].input.ExpressionAttributeValues[":flag"]).toBe(false);
  });
  it("writes true when every tier is still full", async () => {
    send.mockResolvedValueOnce({ Items: [{ sold: 2, capacity: 2 }] }).mockResolvedValueOnce({});
    await syncSoldOut("e1");
    expect(send.mock.calls[1][0].input.ExpressionAttributeValues[":flag"]).toBe(true);
  });
  it("skips the write when the tiers say what the caller already knows", async () => {
    send.mockResolvedValueOnce({ Items: [{ sold: 1, capacity: 2 }] });
    await syncSoldOut("e1", false);
    expect(send).toHaveBeenCalledTimes(1); // only the tier read
  });
  it("writes when the tiers differ from the known flag (a claim filled the last tier)", async () => {
    send.mockResolvedValueOnce({ Items: [{ sold: 2, capacity: 2 }] }).mockResolvedValueOnce({});
    await syncSoldOut("e1", false);
    expect(send.mock.calls[1][0].input.ExpressionAttributeValues[":flag"]).toBe(true);
  });
  it("an event that is no longer published is left alone", async () => {
    send.mockResolvedValueOnce({ Items: [{ sold: 1, capacity: 2 }] }).mockRejectedValueOnce(conditionFailed());
    await expect(syncSoldOut("e1")).resolves.toBeUndefined();
  });
  it("any other error is thrown", async () => {
    send.mockResolvedValueOnce({ Items: [] }).mockRejectedValueOnce(new Error("boom"));
    await expect(syncSoldOut("e1")).rejects.toThrow("boom");
  });
});
import { beforeEach, describe, expect, it, vi } from "vitest";
import { unaliasedReserved } from "../../helpers/reserved-words";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { releaseHoldItems } from "../../../src/lib/tickets/hold-release";
import { GUARD_DAYS, releaseExpiredByTtl, TTL_RELEASE_ITEM, ttlReleaseItems } from "../../../src/lib/tickets/ttl-release";

const hold = { eventId: "e1", userId: "u1", tierId: "t1", holdExpiresAt: "2030-01-01T00:15:00.000Z" };
const NOW_SECONDS = 1_900_000_000;
const canceled = (...codes: string[]) =>
  Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("ttlReleaseItems", () => {
  const items = ttlReleaseItems(hold, NOW_SECONDS);

  it("0 guard: a marker for THIS hold, written only if absent, with its own ttl (Unix seconds)", () => {
    const put = items[TTL_RELEASE_ITEM.guard].Put!;
    expect(put.Item).toEqual({
      PK: "RELEASED#e1#u1#2030-01-01T00:15:00.000Z",
      SK: "GUARD",
      eventId: "e1", userId: "u1", tierId: "t1", holdExpiresAt: hold.holdExpiresAt,
      ttl: NOW_SECONDS + GUARD_DAYS * 86_400,
    });
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK)");
    expect(GUARD_DAYS).toBe(3);
  });

  it("1 tier: taken - 1 while taken > sold, the same item the lazy release builds", () => {
    const upd = items[TTL_RELEASE_ITEM.tier].Update!;
    expect(upd.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(upd.UpdateExpression).toBe("SET #taken = #taken - :one");
    expect(upd.ConditionExpression).toBe("#taken > #sold");
    expect(items[TTL_RELEASE_ITEM.tier]).toEqual(releaseHoldItems("e1", hold)[1]);
  });

  it("uses no bare reserved word", () => {
    for (const e of [items[0].Put!.ConditionExpression!, items[1].Update!.UpdateExpression!, items[1].Update!.ConditionExpression!]) {
      expect(unaliasedReserved(e), e).toEqual([]);
    }
  });
});

describe("releaseExpiredByTtl", () => {
  it("released", async () => {
    send.mockResolvedValueOnce({});
    expect(await releaseExpiredByTtl(hold, NOW_SECONDS)).toBe("released");
  });
  it("duplicate: the guard already exists (record delivered twice)", async () => {
    send.mockRejectedValueOnce(canceled("ConditionalCheckFailed", "None"));
    expect(await releaseExpiredByTtl(hold, NOW_SECONDS)).toBe("duplicate");
  });
  it("inconsistent: counters do not allow it; logged, not retried", async () => {
    send.mockRejectedValueOnce(canceled("None", "ConditionalCheckFailed"));
    expect(await releaseExpiredByTtl(hold, NOW_SECONDS)).toBe("inconsistent");
    expect(console.error).toHaveBeenCalled();
  });
  it("a transaction conflict is thrown, so the record is retried", async () => {
    send.mockRejectedValueOnce(canceled("None", "TransactionConflict"));
    await expect(releaseExpiredByTtl(hold, NOW_SECONDS)).rejects.toThrow();
  });
  it("any other error is thrown", async () => {
    send.mockRejectedValueOnce(new Error("boom"));
    await expect(releaseExpiredByTtl(hold, NOW_SECONDS)).rejects.toThrow("boom");
  });
});
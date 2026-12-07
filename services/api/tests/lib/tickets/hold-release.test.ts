import { beforeEach, describe, expect, it, vi } from "vitest";
import { unaliasedReserved } from "../../helpers/reserved-words";

// The release helpers talk to DynamoDB through ddb.send: replace it, keep the real error helpers.
const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { expiredHoldsQuery, findExpiredHolds, releaseExpiredHolds, releaseHold, releaseHoldItems, RELEASE_ITEM } from "../../../src/lib/tickets/hold-release";

const hold = { userId: "u1", tierId: "t1", holdExpiresAt: "2030-01-01T00:15:00.000Z" };
const NOW = "2030-01-01T01:00:00.000Z";

// What the SDK throws when a transaction is cancelled: one reason code per item, in item order.
const canceled = (...codes: string[]) =>
  Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("releaseHoldItems", () => {
  const items = releaseHoldItems("e1", hold);

  it("deletes the ticket only while it is still the same hold, and gives the slot back", () => {
    expect(items).toHaveLength(2);
    const del = items[RELEASE_ITEM.ticket].Delete!;
    expect(del.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(del.ConditionExpression).toBe("#status = :held AND #holdExpiresAt = :seen");
    expect(del.ExpressionAttributeValues).toEqual({ ":held": "held", ":seen": hold.holdExpiresAt });
    const upd = items[RELEASE_ITEM.tier].Update!;
    expect(upd.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(upd.UpdateExpression).toBe("SET #taken = #taken - :one");
    expect(upd.ConditionExpression).toBe("#taken > #sold");
  });

  it("uses no bare reserved word", () => {
    for (const e of [items[0].Delete!.ConditionExpression!, items[1].Update!.UpdateExpression!, items[1].Update!.ConditionExpression!]) {
      expect(unaliasedReserved(e), e).toEqual([]);
    }
  });
});

describe("releaseHoldItems with extra items", () => {
  const note = { Put: { TableName: "t", Item: { PK: "USER#u1", SK: "NOTIF#x" } } };
  it("adds the caller's items after the two release items, and changes nothing else", () => {
    const withNote = releaseHoldItems("e1", hold, [note]);
    expect(withNote).toHaveLength(3);
    expect(withNote.slice(0, 2)).toEqual(releaseHoldItems("e1", hold));
    expect(withNote[2]).toBe(note);
  });
  it("releaseHold sends them in the same transaction", async () => {
    send.mockResolvedValueOnce({});
    expect(await releaseHold("e1", hold, [note])).toBe("released");
    expect(send.mock.calls[0]![0].input.TransactItems).toHaveLength(3);
  });
  it("no extra items, no note: a plain release is still two items", () => {
    expect(releaseHoldItems("e1", hold)).toHaveLength(2);
  });
});

describe("releaseHold", () => {
  it("released: the transaction went through", async () => {
    send.mockResolvedValueOnce({});
    expect(await releaseHold("e1", hold)).toBe("released");
  });
  it("gone: the ticket condition failed (someone else released or confirmed it)", async () => {
    send.mockRejectedValueOnce(canceled("ConditionalCheckFailed", "None"));
    expect(await releaseHold("e1", hold)).toBe("gone");
  });
  it("gone, and logged: only the tier counter condition failed", async () => {
    send.mockRejectedValueOnce(canceled("None", "ConditionalCheckFailed"));
    expect(await releaseHold("e1", hold)).toBe("gone");
    expect(console.error).toHaveBeenCalled();
  });
  it("conflict: another transaction was in the way", async () => {
    send.mockRejectedValueOnce(canceled("TransactionConflict", "None"));
    expect(await releaseHold("e1", hold)).toBe("conflict");
  });
  it("any other error is rethrown", async () => {
    send.mockRejectedValueOnce(new Error("boom"));
    await expect(releaseHold("e1", hold)).rejects.toThrow("boom");
  });
});

describe("expiredHoldsQuery", () => {
  it("reads one event's holds that expired before now, for one tier, with every name aliased", () => {
    const q = expiredHoldsQuery("e1", "t1", NOW);
    expect(q.IndexName).toBe("GSI3");
    expect(q.KeyConditionExpression).toBe("#pk = :pk AND #sk < :now");
    expect(q.ExpressionAttributeValues).toEqual({ ":pk": "HOLD#e1", ":now": NOW, ":tierId": "t1" });
    expect(q.Limit).toBeUndefined();
    expect(q.ExclusiveStartKey).toBeUndefined();
    for (const e of [q.KeyConditionExpression!, q.FilterExpression!, q.ProjectionExpression!]) expect(unaliasedReserved(e), e).toEqual([]);
  });
  it("passes the page cursor on", () => {
    expect(expiredHoldsQuery("e1", "t1", NOW, { a: 1 }).ExclusiveStartKey).toEqual({ a: 1 });
  });
});

describe("findExpiredHolds", () => {
  it("collects holds across pages and stops when there is no next page", async () => {
    send
      .mockResolvedValueOnce({ Items: [hold], LastEvaluatedKey: { k: 1 } })
      .mockResolvedValueOnce({ Items: [{ ...hold, userId: "u2" }] });
    const found = await findExpiredHolds("e1", "t1", NOW);
    expect(found.map((h) => h.userId)).toEqual(["u1", "u2"]);
    expect(send).toHaveBeenCalledTimes(2);
  });
  it("returns at most max holds", async () => {
    send.mockResolvedValueOnce({ Items: [hold, { ...hold, userId: "u2" }, { ...hold, userId: "u3" }] });
    expect(await findExpiredHolds("e1", "t1", NOW, 2)).toHaveLength(2);
  });
  it("nothing expired: empty list", async () => {
    send.mockResolvedValueOnce({ Items: [] });
    expect(await findExpiredHolds("e1", "t1", NOW)).toEqual([]);
  });
});

describe("releaseExpiredHolds", () => {
  it("releases each hold in turn and counts the ones it released itself", async () => {
    send
      .mockResolvedValueOnce({ Items: [hold, { ...hold, userId: "u2" }] }) // GSI3 query
      .mockResolvedValueOnce({}) // u1 released
      .mockRejectedValueOnce(canceled("ConditionalCheckFailed", "None")); // u2 already released by someone else
    expect(await releaseExpiredHolds("e1", "t1", NOW)).toEqual({ found: 2, released: 1 });
    expect(send).toHaveBeenCalledTimes(3);
  });
  it("no expired holds: found 0, no transaction", async () => {
    send.mockResolvedValueOnce({ Items: [] });
    expect(await releaseExpiredHolds("e1", "t1", NOW)).toEqual({ found: 0, released: 0 });
    expect(send).toHaveBeenCalledTimes(1);
  });
});
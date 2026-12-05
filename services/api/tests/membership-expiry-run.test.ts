import { beforeEach, describe, expect, it, vi } from "vitest";

// The run is tested with the table replaced by a script of answers, in the order the code asks. The best-effort org name reader
// is mocked on its own.
const send = vi.hoisted(() => vi.fn());
const readOrgName = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../src/lib/db")>()),
  ddb: { send },
}));
vi.mock("../src/lib/org-name", () => ({ readOrgName }));
import { MAX_TERMS_PER_RUN, runMembershipExpiry } from "../src/lib/membership-expiry-run";

const NOW = "2030-06-01T01:00:00.000Z";
const END = "2030-06-01T00:00:00.000Z";
const F = "ConditionalCheckFailed";
const member = (orgId: string, userId: string, end = END) => ({ PK: `ORG#${orgId}`, SK: `MEMBER#${userId}`, status: "approved", GSI3PK: "MEMBERTERMS", GSI3SK: end });
const canceled = (...codes: string[]) => Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const kinds = () => send.mock.calls.map((c) => (c[0] as { constructor: { name: string } }).constructor.name);
const txAt = (i: number) => send.mock.calls[i]![0].input.TransactItems;

beforeEach(() => {
  send.mockReset();
  readOrgName.mockReset();
  readOrgName.mockImplementation(async (orgId: string) => (orgId === "o1" ? "Chess Club" : "Debate Society"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runMembershipExpiry", () => {
  it("no ended term: one query, nothing else", async () => {
    send.mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toEqual({ terms: 0, notified: 0, skipped: 0, failed: 0, capped: false });
    expect(kinds()).toEqual(["QueryCommand"]);
    expect(send.mock.calls[0]![0].input).toMatchObject({ IndexName: "GSI3", ExpressionAttributeValues: { ":terms": "MEMBERTERMS", ":now": NOW } });
    expect(readOrgName).not.toHaveBeenCalled();
  });

  it("notes each ended term, one transaction per member, reading each org's name once", async () => {
    send
      .mockResolvedValueOnce({ Items: [member("o1", "u1"), member("o1", "u2"), member("o2", "u3", "2030-05-31T00:00:00.000Z")] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toEqual({ terms: 3, notified: 3, skipped: 0, failed: 0, capped: false });
    expect(kinds()).toEqual(["QueryCommand", "TransactWriteCommand", "TransactWriteCommand", "TransactWriteCommand"]);
    expect(readOrgName.mock.calls).toEqual([["o1"], ["o2"]]);
    expect(txAt(1)[0].Update.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(txAt(1)[0].Update.ExpressionAttributeValues[":termEndsAt"]).toBe(END);
    expect(txAt(1)[1].Put.Item).toMatchObject({ PK: "USER#u1", kind: "membership_expired", orgId: "o1" });
    expect(txAt(1)[1].Put.Item.body).toContain("Chess Club");
    expect(txAt(3)[0].Update.ExpressionAttributeValues[":termEndsAt"]).toBe("2030-05-31T00:00:00.000Z");
    expect(txAt(3)[1].Put.Item.body).toContain("Debate Society");
  });

  it("a member who paid again, was refunded or was noted since the query is skipped, and the others still go", async () => {
    send.mockResolvedValueOnce({ Items: [member("o1", "u1"), member("o1", "u2")] }).mockRejectedValueOnce(canceled(F, "None")).mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toMatchObject({ terms: 2, notified: 1, skipped: 1, failed: 0 });
  });

  it("any other error counts as failed, is logged, and does not stop the others", async () => {
    send
      .mockResolvedValueOnce({ Items: [member("o1", "u1"), member("o1", "u2"), member("o1", "u3")] })
      .mockRejectedValueOnce(canceled("None", "TransactionConflict"))
      .mockRejectedValueOnce(new Error("throttled"))
      .mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toMatchObject({ terms: 3, notified: 1, skipped: 0, failed: 2 });
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it("an unreadable org name still notes, with the plain wording", async () => {
    readOrgName.mockResolvedValueOnce(undefined);
    send.mockResolvedValueOnce({ Items: [member("o1", "u1")] }).mockResolvedValueOnce({});
    await runMembershipExpiry(NOW);
    expect(txAt(1)[1].Put.Item.body).toContain("Your membership in the org has expired.");
  });

  it("follows the paging of the index", async () => {
    const key = { PK: "ORG#o1", SK: "MEMBER#u1", GSI3PK: "MEMBERTERMS", GSI3SK: END };
    send
      .mockResolvedValueOnce({ Items: [member("o1", "u1")], LastEvaluatedKey: key })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ Items: [member("o1", "u2")] })
      .mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toMatchObject({ terms: 2, notified: 2 });
    expect(send.mock.calls[0]![0].input).not.toHaveProperty("ExclusiveStartKey");
    expect(send.mock.calls[2]![0].input.ExclusiveStartKey).toEqual(key);
  });

  it("stops at MAX_TERMS_PER_RUN and says so; the rest is left for the next hour", async () => {
    const many = Array.from({ length: MAX_TERMS_PER_RUN + 5 }, (_, i) => member("o1", `u${i}`));
    send.mockResolvedValueOnce({ Items: many, LastEvaluatedKey: { PK: "x" } });
    send.mockResolvedValue({});
    expect(await runMembershipExpiry(NOW)).toMatchObject({ terms: MAX_TERMS_PER_RUN, notified: MAX_TERMS_PER_RUN, capped: true });
    expect(send).toHaveBeenCalledTimes(1 + MAX_TERMS_PER_RUN); // the next page is never read
  });

  it("a failing query is thrown (the schedule runs again next hour)", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(runMembershipExpiry(NOW)).rejects.toThrow("throttled");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// The run is tested with the table replaced by a script of answers, in the order the code asks.
const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { MAX_MEMBERS_PER_RUN, runMembershipExpiry } from "../../../src/lib/membership/membership-expiry-run";

const NOW = "2030-06-01T01:00:00.000Z";
const END = "2030-06-01T00:00:00.000Z";
const F = "ConditionalCheckFailed";
const org = (id: string, over: Record<string, unknown> = {}) => ({ PK: `ORG#${id}`, SK: "META", orgId: id, name: "Chess Club", membershipFeeCents: 25000, termId: "t2", membershipExpiresAt: END, GSI3PK: "TERMENDS", GSI3SK: END, ...over });
const member = (orgId: string, userId: string) => ({ PK: `ORG#${orgId}`, SK: `MEMBER#${userId}`, status: "approved", paidTermId: "t2" });
const canceled = (...codes: string[]) => Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const condFailed = () => Object.assign(new Error("failed"), { name: "ConditionalCheckFailedException" });
const kinds = () => send.mock.calls.map((c) => (c[0] as { constructor: { name: string } }).constructor.name);
const input = (i: number) => send.mock.calls[i]![0].input;
const ZERO = { orgs: 0, members: 0, notified: 0, skipped: 0, failed: 0, done: 0, capped: false };

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runMembershipExpiry", () => {
  it("no ended term: one query, nothing else", async () => {
    send.mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toEqual(ZERO);
    expect(kinds()).toEqual(["QueryCommand"]);
    expect(input(0)).toMatchObject({ IndexName: "GSI3", ExpressionAttributeValues: { ":terms": "TERMENDS", ":now": NOW } });
  });

  it("notes each paid member of an ended term (one transaction each), then takes the org off the index", async () => {
    send
      .mockResolvedValueOnce({ Items: [org("o1")] })
      .mockResolvedValueOnce({ Items: [member("o1", "u1"), member("o1", "u2")] })
      .mockResolvedValueOnce({}) // u1
      .mockResolvedValueOnce({}) // u2
      .mockResolvedValueOnce({}); // org done
    expect(await runMembershipExpiry(NOW)).toEqual({ ...ZERO, orgs: 1, members: 2, notified: 2, done: 1 });
    expect(kinds()).toEqual(["QueryCommand", "QueryCommand", "TransactWriteCommand", "TransactWriteCommand", "UpdateCommand"]);
    expect(input(1).ExpressionAttributeValues).toMatchObject({ ":pk": "ORG#o1", ":termId": "t2" });
    const t1 = input(2).TransactItems;
    expect(t1[0].Update.Key).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(t1[2].Put.Item).toMatchObject({ PK: "USER#u1", kind: "membership_ended", orgId: "o1" });
    expect(t1[2].Put.Item.body).toContain("Chess Club"); // the name comes with the index entry
    expect(input(4)).toMatchObject({ Key: { PK: "ORG#o1", SK: "META" }, UpdateExpression: "REMOVE #g3pk, #g3sk" });
  });

  it("a free term notes EVERY approved member (not only payers), with the same wording", async () => {
    send
      .mockResolvedValueOnce({ Items: [org("o1", { membershipFeeCents: 0 })] })
      .mockResolvedValueOnce({ Items: [{ PK: "ORG#o1", SK: "MEMBER#u9", status: "approved" }] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toEqual({ ...ZERO, orgs: 1, members: 1, notified: 1, done: 1 });
    expect(input(1).FilterExpression).not.toContain("#paidTerm");
    expect(input(2).TransactItems[0].Update.ConditionExpression).not.toContain("#paidTerm");
    expect(input(2).TransactItems[2].Put.Item).toMatchObject({ PK: "USER#u9", kind: "membership_ended" });
  });
  it("a term with a fee notes only the members who paid for it", async () => {
    send.mockResolvedValueOnce({ Items: [org("o1")] }).mockResolvedValueOnce({ Items: [] }).mockResolvedValueOnce({});
    await runMembershipExpiry(NOW);
    expect(input(1).FilterExpression).toContain("#paidTerm = :termId");
  });

  it("a member refused by a condition (refunded, removed, told, or the date moved) is skipped; the others still go", async () => {
    send
      .mockResolvedValueOnce({ Items: [org("o1")] })
      .mockResolvedValueOnce({ Items: [member("o1", "u1"), member("o1", "u2"), member("o1", "u3")] })
      .mockRejectedValueOnce(canceled(F, "None", "None"))
      .mockRejectedValueOnce(canceled("None", F, "None"))
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toMatchObject({ members: 3, notified: 1, skipped: 2, failed: 0, done: 1 });
  });

  it("any other error counts as failed, is logged, and keeps the org on the index for the next hour", async () => {
    send
      .mockResolvedValueOnce({ Items: [org("o1")] })
      .mockResolvedValueOnce({ Items: [member("o1", "u1"), member("o1", "u2")] })
      .mockRejectedValueOnce(new Error("throttled"))
      .mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toMatchObject({ members: 2, notified: 1, failed: 1, done: 0 });
    expect(kinds()).not.toContain("UpdateCommand");
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  it("an org whose date was changed meanwhile stays listed (its done-update is refused), and the run goes on", async () => {
    send
      .mockResolvedValueOnce({ Items: [org("o1"), org("o2")] })
      .mockResolvedValueOnce({ Items: [] })
      .mockRejectedValueOnce(condFailed())
      .mockResolvedValueOnce({ Items: [] })
      .mockResolvedValueOnce({});
    expect(await runMembershipExpiry(NOW)).toMatchObject({ orgs: 2, done: 1 });
  });

  it("follows the paging of orgs and of members", async () => {
    const orgKey = { PK: "ORG#o1", SK: "META", GSI3PK: "TERMENDS", GSI3SK: END };
    const memberKey = { PK: "ORG#o1", SK: "MEMBER#u1" };
    send
      .mockResolvedValueOnce({ Items: [org("o1")], LastEvaluatedKey: orgKey })
      .mockResolvedValueOnce({ Items: [member("o1", "u1")], LastEvaluatedKey: memberKey })
      .mockResolvedValueOnce({}) // u1
      .mockResolvedValueOnce({ Items: [] })
      .mockResolvedValueOnce({}) // o1 done
      .mockResolvedValueOnce({ Items: [org("o2")] })
      .mockResolvedValueOnce({ Items: [] })
      .mockResolvedValueOnce({}); // o2 done
    expect(await runMembershipExpiry(NOW)).toMatchObject({ orgs: 2, members: 1, notified: 1, done: 2 });
    expect(input(3).ExclusiveStartKey).toEqual(memberKey);
    expect(input(5).ExclusiveStartKey).toEqual(orgKey);
  });

  it("stops at MAX_MEMBERS_PER_RUN and says so; the org stays listed for the next hour", async () => {
    const many = Array.from({ length: MAX_MEMBERS_PER_RUN + 5 }, (_, i) => member("o1", `u${i}`));
    send.mockResolvedValueOnce({ Items: [org("o1"), org("o2")] }).mockResolvedValueOnce({ Items: many });
    send.mockResolvedValue({});
    expect(await runMembershipExpiry(NOW)).toMatchObject({ orgs: 1, members: MAX_MEMBERS_PER_RUN, notified: MAX_MEMBERS_PER_RUN, done: 0, capped: true });
    expect(send).toHaveBeenCalledTimes(2 + MAX_MEMBERS_PER_RUN); // no done-update, and o2 is never read
  });

  it("an org without a name still notes, with the plain wording", async () => {
    send.mockResolvedValueOnce({ Items: [org("o1", { name: undefined })] }).mockResolvedValueOnce({ Items: [member("o1", "u1")] }).mockResolvedValue({});
    await runMembershipExpiry(NOW);
    expect(input(2).TransactItems[2].Put.Item.body).toContain("Your membership in the org has ended.");
  });

  it("a failing query is thrown (the schedule runs again next hour)", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(runMembershipExpiry(NOW)).rejects.toThrow("throttled");
  });
});

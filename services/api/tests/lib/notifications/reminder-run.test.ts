import { beforeEach, describe, expect, it, vi } from "vitest";

// The run is tested with the table replaced by a script of answers, in the order the code asks.
const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { MAX_TICKETS_PER_RUN, runReminders } from "../../../src/lib/notifications/reminder-run";

const NOW = "2030-05-31T09:00:00.000Z";
const F = "ConditionalCheckFailed";
const event = (id: string, title = "Gala") => ({ PK: `EVENT#${id}`, SK: "META", eventId: id, title, startsAt: "2030-06-01T00:00:00Z", status: "published" });
const ticket = (eventId: string, userId: string) => ({ PK: `EVENT#${eventId}`, SK: `TICKET#${userId}`, status: "confirmed" });
const canceled = (...codes: string[]) => Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const kinds = () => send.mock.calls.map((c) => (c[0] as { constructor: { name: string } }).constructor.name);

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runReminders", () => {
  it("no event starts in the window: one query, nothing else", async () => {
    send.mockResolvedValueOnce({});
    expect(await runReminders(NOW)).toEqual({ events: 0, tickets: 0, reminded: 0, skipped: 0, failed: 0, capped: false });
    expect(kinds()).toEqual(["QueryCommand"]);
    expect(send.mock.calls[0]![0].input.IndexName).toBe("GSI2");
  });

  it("reminds each ticket of each event, one transaction per ticket", async () => {
    send
      .mockResolvedValueOnce({ Items: [event("e1"), event("e2", "Quiz Night")] })
      .mockResolvedValueOnce({ Items: [ticket("e1", "u1"), ticket("e1", "u2")] })
      .mockResolvedValueOnce({}) // u1
      .mockResolvedValueOnce({}) // u2
      .mockResolvedValueOnce({ Items: [ticket("e2", "u3")] })
      .mockResolvedValueOnce({}); // u3
    expect(await runReminders(NOW)).toEqual({ events: 2, tickets: 3, reminded: 3, skipped: 0, failed: 0, capped: false });
    expect(kinds()).toEqual(["QueryCommand", "QueryCommand", "TransactWriteCommand", "TransactWriteCommand", "QueryCommand", "TransactWriteCommand"]);
    const t1 = send.mock.calls[2]![0].input.TransactItems;
    expect(t1[0].Update.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(t1[1].Put.Item).toMatchObject({ PK: "USER#u1", kind: "event_reminder", body: "Reminder: Gala starts Sat 1 Jun, 8:00 AM (Philippine time)." });
    expect(send.mock.calls[5]![0].input.TransactItems[1].Put.Item).toMatchObject({ PK: "USER#u3", body: "Reminder: Quiz Night starts Sat 1 Jun, 8:00 AM (Philippine time)." });
  });

  it("an event with no tickets to remind costs one read", async () => {
    send.mockResolvedValueOnce({ Items: [event("e1")] }).mockResolvedValueOnce({ Items: [] });
    expect(await runReminders(NOW)).toMatchObject({ events: 1, tickets: 0, reminded: 0 });
  });

  it("a ticket that changed since the query (cancelled, used, reminded by another run) is skipped, and the others still go", async () => {
    send
      .mockResolvedValueOnce({ Items: [event("e1")] })
      .mockResolvedValueOnce({ Items: [ticket("e1", "u1"), ticket("e1", "u2")] })
      .mockRejectedValueOnce(canceled(F, "None"))
      .mockResolvedValueOnce({});
    expect(await runReminders(NOW)).toMatchObject({ tickets: 2, reminded: 1, skipped: 1, failed: 0 });
  });

  it("any other error counts as failed, is logged, and does not stop the others", async () => {
    send
      .mockResolvedValueOnce({ Items: [event("e1")] })
      .mockResolvedValueOnce({ Items: [ticket("e1", "u1"), ticket("e1", "u2"), ticket("e1", "u3")] })
      .mockRejectedValueOnce(canceled("None", "TransactionConflict"))
      .mockRejectedValueOnce(new Error("throttled"))
      .mockResolvedValueOnce({});
    expect(await runReminders(NOW)).toMatchObject({ tickets: 3, reminded: 1, skipped: 0, failed: 2 });
    expect(console.error).toHaveBeenCalledTimes(2);
  });

  it("follows the paging of events and of tickets", async () => {
    const evKey = { PK: "EVENT#e1", SK: "META", GSI2PK: "EVENTS", GSI2SK: "x" };
    const tkKey = { PK: "EVENT#e1", SK: "TICKET#u1" };
    send
      .mockResolvedValueOnce({ Items: [event("e1")], LastEvaluatedKey: evKey })
      .mockResolvedValueOnce({ Items: [ticket("e1", "u1")], LastEvaluatedKey: tkKey })
      .mockResolvedValueOnce({}) // u1
      .mockResolvedValueOnce({ Items: [ticket("e1", "u2")] })
      .mockResolvedValueOnce({}) // u2
      .mockResolvedValueOnce({ Items: [event("e2")] })
      .mockResolvedValueOnce({ Items: [] });
    expect(await runReminders(NOW)).toMatchObject({ events: 2, tickets: 2, reminded: 2 });
    expect(send.mock.calls[2 + 1]![0].input.ExclusiveStartKey).toEqual(tkKey);
    expect(send.mock.calls[5]![0].input.ExclusiveStartKey).toEqual(evKey);
  });

  it("stops at MAX_TICKETS_PER_RUN and says so; the rest is left for the next hour", async () => {
    const many = Array.from({ length: MAX_TICKETS_PER_RUN + 5 }, (_, i) => ticket("e1", `u${i}`));
    send.mockResolvedValueOnce({ Items: [event("e1"), event("e2")] }).mockResolvedValueOnce({ Items: many });
    send.mockResolvedValue({});
    const counts = await runReminders(NOW);
    expect(counts).toMatchObject({ events: 1, tickets: MAX_TICKETS_PER_RUN, reminded: MAX_TICKETS_PER_RUN, capped: true });
    expect(send).toHaveBeenCalledTimes(2 + MAX_TICKETS_PER_RUN); // e2 is never read
  });

  it("an event without a title still reminds, with the plain wording", async () => {
    send.mockResolvedValueOnce({ Items: [{ ...event("e1"), title: undefined }] }).mockResolvedValueOnce({ Items: [ticket("e1", "u1")] }).mockResolvedValueOnce({});
    await runReminders(NOW);
    expect(send.mock.calls[2]![0].input.TransactItems[1].Put.Item.body).toBe("Reminder: your event starts Sat 1 Jun, 8:00 AM (Philippine time).");
  });

  it("a failing query is thrown (the schedule runs again next hour)", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    await expect(runReminders(NOW)).rejects.toThrow("throttled");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

const runReminders = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/notifications/reminder-run", () => ({ runReminders }));
import { handler } from "../../src/handlers/send-event-reminders";

beforeEach(() => {
  runReminders.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("send-event-reminders", () => {
  it("runs the sweep for the current time, logs the counts and returns them", async () => {
    const counts = { events: 1, tickets: 2, reminded: 2, skipped: 0, failed: 0, capped: false };
    runReminders.mockResolvedValueOnce(counts);
    const before = Date.now();
    expect(await handler()).toEqual(counts);
    const now = runReminders.mock.calls[0]![0] as string;
    expect(Date.parse(now)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(now)).toBeLessThanOrEqual(Date.now());
    expect(console.log).toHaveBeenCalledWith("event reminders", JSON.stringify(counts));
  });
  it("a failed sweep is thrown", async () => {
    runReminders.mockRejectedValueOnce(new Error("throttled"));
    await expect(handler()).rejects.toThrow("throttled");
  });
});

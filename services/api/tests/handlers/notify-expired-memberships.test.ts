import { beforeEach, describe, expect, it, vi } from "vitest";

const runMembershipExpiry = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/membership/membership-expiry-run", () => ({ runMembershipExpiry }));
import { handler } from "../../src/handlers/notify-expired-memberships";

beforeEach(() => {
  runMembershipExpiry.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("notify-expired-memberships", () => {
  it("runs the sweep for the current time, logs the counts and returns them", async () => {
    const counts = { orgs: 1, members: 2, notified: 2, skipped: 0, failed: 0, done: 1, capped: false };
    runMembershipExpiry.mockResolvedValueOnce(counts);
    const before = Date.now();
    expect(await handler()).toEqual(counts);
    const now = runMembershipExpiry.mock.calls[0]![0] as string;
    expect(Date.parse(now)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(now)).toBeLessThanOrEqual(Date.now());
    expect(console.log).toHaveBeenCalledWith("membership expiry", JSON.stringify(counts));
  });
  it("a failed sweep is thrown", async () => {
    runMembershipExpiry.mockRejectedValueOnce(new Error("throttled"));
    await expect(handler()).rejects.toThrow("throttled");
  });
});

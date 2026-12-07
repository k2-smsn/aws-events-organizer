import { beforeEach, describe, expect, it, vi } from "vitest";

// Step 12j: the demo-reset Lambda, called as EventBridge Scheduler (or the manual script) calls it. Its steps are replaced, so
// this checks only which steps run, in which order, and that the lock is always given back.
const steps = vi.hoisted(() => ({
  takeLock: vi.fn(),
  releaseLock: vi.fn(),
  personaProblem: vi.fn(),
  setPassword: vi.fn(),
  ensurePersonas: vi.fn(),
  deleteOtherUsers: vi.fn(),
  wipeTable: vi.fn(),
  wipeMedia: vi.fn(),
  writeSeed: vi.fn(),
}));
const getSecret = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/account/demo-reset", () => steps);
vi.mock("../../src/lib/core/secrets", () => ({ getSecret }));
import { handler } from "../../src/handlers/demo-reset";

const IDS = { admin: "a", director: "b", officer: "c", student: "d", student2: "e" };
let order: string[];

beforeEach(() => {
  order = [];
  for (const [name, fn] of Object.entries(steps)) fn.mockReset().mockImplementation(async () => void order.push(name));
  steps.takeLock.mockImplementation(async () => (order.push("takeLock"), true));
  steps.personaProblem.mockImplementation(async () => (order.push("personaProblem"), null));
  steps.ensurePersonas.mockImplementation(async () => (order.push("ensurePersonas"), IDS));
  steps.deleteOtherUsers.mockImplementation(async () => (order.push("deleteOtherUsers"), 2));
  steps.wipeTable.mockImplementation(async () => (order.push("wipeTable"), 900));
  steps.wipeMedia.mockImplementation(async () => (order.push("wipeMedia"), 3));
  getSecret.mockReset().mockResolvedValue("pw");
  process.env.USER_POOL_ID = "pool";
  process.env.MEDIA_BUCKET = "bucket";
  process.env.DEMO_PASSWORD_PARAM = "/org-events/dev/demo-password";
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("demo-reset handler", () => {
  it("reset: accounts first, then the other users, the table, the media, the seed; the lock is given back", async () => {
    const res = await handler({ mode: "reset" });
    expect(order).toEqual(["takeLock", "ensurePersonas", "deleteOtherUsers", "wipeTable", "wipeMedia", "writeSeed", "releaseLock"]);
    expect(getSecret).toHaveBeenCalledWith("/org-events/dev/demo-password");
    expect(steps.ensurePersonas).toHaveBeenCalledWith("pool", "pw");
    expect(steps.deleteOtherUsers).toHaveBeenCalledWith("pool", Object.values(IDS));
    expect(steps.wipeMedia).toHaveBeenCalledWith("bucket");
    const seed = steps.writeSeed.mock.calls[0][0] as Record<string, unknown>[];
    expect(seed.some((i) => i.PK === "USER#d" && i.SK === "PROFILE")).toBe(true);
    expect(res).toMatchObject({ mode: "reset", reset: true, usersDeleted: 2, itemsDeleted: 900, filesDeleted: 3, itemsWritten: seed.length });
  });

  it("guard with every account whole: only the shared password is put back on each", async () => {
    const res = await handler({ mode: "guard" });
    expect(res).toEqual({ mode: "guard", reset: false });
    expect(order.filter((s) => s !== "setPassword")).toEqual(["takeLock", "personaProblem", "releaseLock"]);
    expect(steps.setPassword.mock.calls.map((c) => c[1])).toEqual([
      "admin@example.com",
      "director@example.com",
      "officer@example.com",
      "student@example.com",
      "student2@example.com",
    ]);
    expect(steps.wipeTable).not.toHaveBeenCalled();
  });

  it("guard that finds a missing account runs the full reset and says why", async () => {
    steps.personaProblem.mockResolvedValueOnce("student@example.com is missing");
    const res = await handler({ mode: "guard" });
    expect(res).toMatchObject({ mode: "guard", reset: true, reason: "student@example.com is missing" });
    expect(steps.writeSeed).toHaveBeenCalledTimes(1);
    expect(steps.setPassword).not.toHaveBeenCalled();
  });

  it("a lock held by another run: nothing happens and the lock is not touched", async () => {
    steps.takeLock.mockResolvedValueOnce(false);
    expect(await handler({ mode: "reset" })).toEqual({ mode: "reset", skipped: "locked" });
    expect(steps.ensurePersonas).not.toHaveBeenCalled();
    expect(steps.releaseLock).not.toHaveBeenCalled();
  });

  it("a failing step gives the lock back and fails the run", async () => {
    steps.wipeTable.mockRejectedValueOnce(new Error("throttled"));
    await expect(handler({ mode: "reset" })).rejects.toThrow("throttled");
    expect(steps.releaseLock).toHaveBeenCalledTimes(1);
    expect(steps.writeSeed).not.toHaveBeenCalled();
  });

  it("an unknown mode is refused before anything runs", async () => {
    await expect(handler({ mode: "wipe" })).rejects.toThrow('mode must be "reset" or "guard"');
    await expect(handler({})).rejects.toThrow();
    expect(order).toEqual([]);
  });
});

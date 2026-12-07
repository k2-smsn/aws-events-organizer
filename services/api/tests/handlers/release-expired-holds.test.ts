import { beforeEach, describe, expect, it, vi } from "vitest";
import type { StreamRecord } from "../../src/lib/tickets/ttl-hold";

// The handler is tested with the release step replaced, to check the batch logic on its own.
const release = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/tickets/ttl-release", () => ({ releaseExpiredByTtl: release }));
import { handler } from "../../src/handlers/release-expired-holds";

const record = (seq: string | undefined, userId: string): StreamRecord => ({
  eventName: "REMOVE",
  userIdentity: { type: "Service", principalId: "dynamodb.amazonaws.com" },
  dynamodb: {
    ...(seq !== undefined && { SequenceNumber: seq }),
    OldImage: { status: { S: "held" }, eventId: { S: "e1" }, userId: { S: userId }, tierId: { S: "t1" }, holdExpiresAt: { S: "2030-01-01T00:15:00.000Z" } },
  },
});

beforeEach(() => {
  release.mockReset();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("release-expired-holds handler", () => {
  it("releases every TTL-deleted hold and reports no failures", async () => {
    release.mockResolvedValue("released");
    const out = await handler({ Records: [record("1", "u1"), record("2", "u2")] });
    expect(out).toEqual({ batchItemFailures: [] });
    expect(release).toHaveBeenCalledTimes(2);
    expect(release.mock.calls[0][0]).toEqual({ eventId: "e1", userId: "u1", tierId: "t1", holdExpiresAt: "2030-01-01T00:15:00.000Z" });
  });

  it("skips records that are not TTL deletions of held tickets", async () => {
    const out = await handler({ Records: [{ ...record("1", "u1"), eventName: "MODIFY" }, { eventName: "REMOVE" }] });
    expect(out).toEqual({ batchItemFailures: [] });
    expect(release).not.toHaveBeenCalled();
  });

  it("reports only the failed record, keeps going with the others", async () => {
    release.mockResolvedValueOnce("released").mockRejectedValueOnce(new Error("conflict")).mockResolvedValueOnce("duplicate");
    const out = await handler({ Records: [record("1", "u1"), record("2", "u2"), record("3", "u3")] });
    expect(out).toEqual({ batchItemFailures: [{ itemIdentifier: "2" }] });
    expect(release).toHaveBeenCalledTimes(3);
  });

  it("a failure without a sequence number fails the whole batch", async () => {
    release.mockRejectedValueOnce(new Error("boom"));
    await expect(handler({ Records: [record(undefined, "u1")] })).rejects.toThrow("boom");
  });

  it("an empty event is fine", async () => {
    expect(await handler({})).toEqual({ batchItemFailures: [] });
  });
});
import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { readUserName } from "../../../src/lib/account/user-name";

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("readUserName", () => {
  it("reads only the name of the user's profile", async () => {
    send.mockResolvedValueOnce({ Item: { name: "Ana Reyes" } });
    expect(await readUserName("u1")).toBe("Ana Reyes");
    const input = send.mock.calls[0]![0].input;
    expect(input.Key).toEqual({ PK: "USER#u1", SK: "PROFILE" });
    expect(input.ProjectionExpression).toBe("#name");
    expect(input.ExpressionAttributeNames).toEqual({ "#name": "name" });
  });
  it("a user without a profile gives undefined", async () => {
    send.mockResolvedValueOnce({});
    expect(await readUserName("u1")).toBeUndefined();
  });
  it("a failed read gives undefined and is logged: a log entry keeps the id, so the action goes on", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    expect(await readUserName("u1")).toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});

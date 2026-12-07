import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { readAttribute } from "../../../src/lib/core/read-attribute";

const KEY = { PK: "EVENT#e1", SK: "META" };

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("readAttribute", () => {
  it("reads only the one attribute, aliased", async () => {
    send.mockResolvedValueOnce({ Item: { title: "Open Lab" } });
    expect(await readAttribute(KEY, "title", "event title", "e1")).toBe("Open Lab");
    const input = send.mock.calls[0]![0].input;
    expect(input.Key).toEqual(KEY);
    expect(input.ProjectionExpression).toBe("#title");
    expect(input.ExpressionAttributeNames).toEqual({ "#title": "title" });
  });
  it("an item that is not there gives undefined", async () => {
    send.mockResolvedValueOnce({});
    expect(await readAttribute(KEY, "title", "event title", "e1")).toBeUndefined();
  });
  it("a failed read gives undefined and logs what failed", async () => {
    const err = new Error("throttled");
    send.mockRejectedValueOnce(err);
    expect(await readAttribute(KEY, "title", "event title", "e1")).toBeUndefined();
    expect(console.error).toHaveBeenCalledWith("event title read failed", "e1", err);
  });
});

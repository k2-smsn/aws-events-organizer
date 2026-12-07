import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { readEventTitle } from "../../../src/lib/events/event-title";

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("readEventTitle", () => {
  it("reads only the title of the event's META item", async () => {
    send.mockResolvedValueOnce({ Item: { title: "Gala" } });
    expect(await readEventTitle("e1")).toBe("Gala");
    const input = send.mock.calls[0]![0].input;
    expect(input.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(input.ProjectionExpression).toBe("#title");
    expect(input.ExpressionAttributeNames).toEqual({ "#title": "title" });
  });
  it("an event that is not there gives undefined", async () => {
    send.mockResolvedValueOnce({});
    expect(await readEventTitle("e1")).toBeUndefined();
  });
  it("a failed read gives undefined and is logged: a note must never fail the work it announces", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    expect(await readEventTitle("e1")).toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});

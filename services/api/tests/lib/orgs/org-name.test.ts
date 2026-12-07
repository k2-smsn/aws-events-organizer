import { beforeEach, describe, expect, it, vi } from "vitest";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { readOrgName } from "../../../src/lib/orgs/org-name";

beforeEach(() => {
  send.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("readOrgName", () => {
  it("reads only the name of the org's META item", async () => {
    send.mockResolvedValueOnce({ Item: { name: "Robotics Club" } });
    expect(await readOrgName("o1")).toBe("Robotics Club");
    const input = send.mock.calls[0]![0].input;
    expect(input.Key).toEqual({ PK: "ORG#o1", SK: "META" });
    expect(input.ProjectionExpression).toBe("#name");
    expect(input.ExpressionAttributeNames).toEqual({ "#name": "name" });
  });
  it("an org that is not there gives undefined", async () => {
    send.mockResolvedValueOnce({});
    expect(await readOrgName("o1")).toBeUndefined();
  });
  it("a failed read gives undefined and is logged: a note must never fail the work it announces", async () => {
    send.mockRejectedValueOnce(new Error("throttled"));
    expect(await readOrgName("o1")).toBeUndefined();
    expect(console.error).toHaveBeenCalled();
  });
});

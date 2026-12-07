 import { beforeEach, describe, expect, it, vi } from "vitest";
import { unaliasedReserved } from "../../helpers/reserved-words";

const send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
import { TABLE } from "../../../src/lib/core/db";
import { eventMetasInput, loadEventMetas } from "../../../src/lib/events/event-metas";

beforeEach(() => send.mockReset());

describe("eventMetasInput", () => {
  it("asks for the META item of each event, with every attribute name aliased and used", () => {
    const input = eventMetasInput(["e1", "e2"]);
    const req = input.RequestItems![TABLE];
    expect(req.Keys).toEqual([{ PK: "EVENT#e1", SK: "META" }, { PK: "EVENT#e2", SK: "META" }]);
    expect(unaliasedReserved(req.ProjectionExpression!)).toEqual([]);
    for (const alias of Object.keys(req.ExpressionAttributeNames!)) expect(req.ProjectionExpression, alias).toContain(alias);
  });
});

describe("loadEventMetas", () => {
  it("returns a map by eventId and asks only once per distinct event", async () => {
    send.mockResolvedValueOnce({ Responses: { [TABLE]: [{ eventId: "e1", title: "A" }, { eventId: "e2", title: "B" }] } });
    const map = await loadEventMetas(["e1", "e2", "e1"]);
    expect(map.get("e2")).toEqual({ eventId: "e2", title: "B" });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0].input.RequestItems[TABLE].Keys).toHaveLength(2);
  });
  it("no ids: no request", async () => {
    expect((await loadEventMetas([])).size).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });
  it("an event that did not come back is simply absent", async () => {
    send.mockResolvedValueOnce({ Responses: { [TABLE]: [] } });
    expect((await loadEventMetas(["e1"])).has("e1")).toBe(false);
  });
});
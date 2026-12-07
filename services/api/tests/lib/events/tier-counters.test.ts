import { describe, expect, it } from "vitest";
import { releaseHoldItems } from "../../../src/lib/tickets/hold-release";
import { releaseTierSlot } from "../../../src/lib/events/tier-counters";
import { ttlReleaseItems } from "../../../src/lib/tickets/ttl-release";
import { unaliasedReserved } from "../../helpers/reserved-words";

describe("releaseTierSlot", () => {
  const upd = releaseTierSlot("e1", "t1").Update!;

  it("takes one slot off taken, only while taken > sold", () => {
    expect(upd.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(upd.UpdateExpression).toBe("SET #taken = #taken - :one");
    expect(upd.ConditionExpression).toBe("#taken > #sold");
    expect(upd.ExpressionAttributeValues).toEqual({ ":one": 1 });
  });

  it("aliases every attribute name and uses every alias", () => {
    const text = `${upd.UpdateExpression} ${upd.ConditionExpression}`;
    expect(unaliasedReserved(text)).toEqual([]);
    for (const alias of Object.keys(upd.ExpressionAttributeNames!)) expect(text).toContain(alias);
  });

  it("is the tier update of both release paths (lazy release and TTL backstop)", () => {
    const hold = { eventId: "e1", userId: "u1", tierId: "t1", holdExpiresAt: "2030-01-01T00:00:00.000Z" };
    expect(releaseHoldItems("e1", hold)[1]).toEqual(releaseTierSlot("e1", "t1"));
    expect(ttlReleaseItems(hold, 1)[1]).toEqual(releaseTierSlot("e1", "t1"));
  });
});
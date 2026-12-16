import { describe, expect, it } from "vitest";
import { unaliasedReserved } from "../../helpers/reserved-words";
import { JOB_KEEP_DAYS, parseRecallBody, REASON_MAX, REASON_MIN, recallBlocker, RECALL_ITEM, recallItems, recallUpdateInput } from "../../../src/lib/events/event-recall";

describe("parseRecallBody", () => {
  it("refuses a reason with control characters", () => {
    expect(parseRecallBody(JSON.stringify({ reason: "Venue\u0000flooded" }))).toEqual({ ok: false, error: "reason: must not contain control characters" });
  });
  it("accepts a reason and trims it", () => {
    expect(parseRecallBody(JSON.stringify({ reason: "  Venue flooded  " }))).toEqual({ ok: true, reason: "Venue flooded" });
  });
  it("accepts exactly the minimum and maximum length", () => {
    expect(parseRecallBody(JSON.stringify({ reason: "a".repeat(REASON_MIN) })).ok).toBe(true);
    expect(parseRecallBody(JSON.stringify({ reason: "a".repeat(REASON_MAX) })).ok).toBe(true);
  });
  it("rejects too short (also after trimming), too long, missing and non-text reasons", () => {
    expect(parseRecallBody(JSON.stringify({ reason: "abcd" })).ok).toBe(false);
    expect(parseRecallBody(JSON.stringify({ reason: "      " })).ok).toBe(false);
    expect(parseRecallBody(JSON.stringify({ reason: " ab " })).ok).toBe(false);
    expect(parseRecallBody(JSON.stringify({ reason: "a".repeat(REASON_MAX + 1) })).ok).toBe(false);
    expect(parseRecallBody(JSON.stringify({}))).toEqual({ ok: false, error: "reason: is required" });
    expect(parseRecallBody(JSON.stringify({ reason: 12345 }))).toEqual({ ok: false, error: "reason: must be text" });
    expect(parseRecallBody(JSON.stringify({ reason: null }))).toEqual({ ok: false, error: "reason: must be text" });
  });
  it("rejects extra keys and bodies that are not a JSON object", () => {
    expect(parseRecallBody(JSON.stringify({ reason: "Venue flooded", notify: true }))).toEqual({ ok: false, error: 'Unrecognized key: "notify"' });
    expect(parseRecallBody(undefined).ok).toBe(false);
    expect(parseRecallBody("not json").ok).toBe(false);
    expect(parseRecallBody("[]").ok).toBe(false);
    expect(parseRecallBody("null").ok).toBe(false);
  });
});

describe("recallBlocker", () => {
  const NOW = "2030-01-01T00:00:00.000Z";
  const ok = { orgId: "o1", status: "published", startsAt: "2030-02-01T00:00:00.000Z" };

  it("a published event of this org that has not started can be recalled", () => {
    expect(recallBlocker(ok, "o1", NOW)).toBeNull();
  });
  it("unknown event or another org's event: 404", () => {
    expect(recallBlocker(undefined, "o1", NOW)).toEqual({ status: 404, error: "Event not found" });
    expect(recallBlocker(ok, "o2", NOW)).toEqual({ status: 404, error: "Event not found" });
  });
  it("a draft, an already recalled event and any other status: 409 with their own message", () => {
    expect(recallBlocker({ ...ok, status: "draft" }, "o1", NOW)).toMatchObject({ status: 409, error: expect.stringContaining("draft") });
    expect(recallBlocker({ ...ok, status: "recalled" }, "o1", NOW)).toMatchObject({ status: 409, error: expect.stringContaining("already recalled") });
    expect(recallBlocker({ ...ok, status: "weird" }, "o1", NOW)).toMatchObject({ status: 409 });
  });
  it("an event that has started (or starts right now): 409", () => {
    expect(recallBlocker({ ...ok, startsAt: "2029-12-31T00:00:00.000Z" }, "o1", NOW)).toMatchObject({ status: 409, error: expect.stringContaining("already started") });
    expect(recallBlocker({ ...ok, startsAt: NOW }, "o1", NOW)).toMatchObject({ status: 409 });
  });
});

describe("recallUpdateInput", () => {
  const input = recallUpdateInput("e1", "u1", "Venue flooded", "2030-01-01T00:00:00.000Z");

  it("recalls the event item, records who/when/why and removes it from the public list index", () => {
    expect(input.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(input.UpdateExpression).toContain("#status = :recalled");
    expect(input.UpdateExpression).toContain("REMOVE #gsi2pk, #gsi2sk");
    expect(input.ExpressionAttributeNames["#gsi2pk"]).toBe("GSI2PK");
    expect(input.ExpressionAttributeNames["#gsi2sk"]).toBe("GSI2SK");
    expect(input.ExpressionAttributeValues).toEqual({
      ":recalled": "recalled", ":published": "published", ":now": "2030-01-01T00:00:00.000Z", ":by": "u1", ":reason": "Venue flooded",
    });
  });
  it("only while the event is still published and has not started", () => {
    expect(input.ConditionExpression).toBe("#status = :published AND #startsAt > :now");
  });
  it("uses no bare reserved word, every alias and every value is used", () => {
    expect(unaliasedReserved(input.UpdateExpression)).toEqual([]);
    expect(unaliasedReserved(input.ConditionExpression)).toEqual([]);
    const text = `${input.UpdateExpression} ${input.ConditionExpression}`;
    for (const alias of Object.keys(input.ExpressionAttributeNames)) expect(text, alias).toContain(alias);
    for (const placeholder of Object.keys(input.ExpressionAttributeValues)) expect(text, placeholder).toContain(placeholder);
  });
});

describe("recallItems (Phase A transaction)", () => {
  const NOW = "2030-01-01T00:00:00.000Z";
  const items = recallItems({ eventId: "e1", orgId: "o1", recalledBy: "u1", reason: "Venue flooded", now: NOW });

  it("two items, in the order RECALL_ITEM names", () => {
    expect(items).toHaveLength(2);
    expect(items[RECALL_ITEM.event].Update).toBeDefined();
    expect(items[RECALL_ITEM.job].Put).toBeDefined();
  });
  it("0 event: exactly the conditional recall update", () => {
    expect(items[RECALL_ITEM.event].Update).toEqual(recallUpdateInput("e1", "u1", "Venue flooded", NOW));
  });
  it("1 job: a pending job item in its own partition, written only if absent, with a ttl about 30 days ahead", () => {
    const put = items[RECALL_ITEM.job].Put!;
    expect(put.Item).toEqual({
      PK: "RECALL#e1", SK: "JOB", eventId: "e1", orgId: "o1", status: "pending", createdAt: NOW,
      ttl: Date.parse(NOW) / 1000 + JOB_KEEP_DAYS * 86_400,
    });
    expect(put.ConditionExpression).toBe("attribute_not_exists(PK)");
    expect(JOB_KEEP_DAYS).toBe(30);
  });
});
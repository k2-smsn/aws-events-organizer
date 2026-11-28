import { describe, expect, it } from "vitest";
import { CHECK_IN_ITEM, CHECK_IN_LEAD_HOURS, CHECK_IN_MESSAGES, checkInItems, parseCheckInBody, planCheckIn } from "../src/lib/check-in";
import { unaliasedReserved } from "./reserved-words";

const START = "2030-06-15T12:00:00.000Z";
const END = "2030-06-15T16:00:00.000Z";
const CREATED = "2030-06-01T08:00:00.123Z";
const createdAtMs = Date.parse(CREATED);
const event = { status: "published", startsAt: START, endsAt: END };
const ticket = { status: "confirmed", tierId: "t1", createdAt: CREATED };
const HOUR = 3_600_000;
const at = (iso: string, plusMs = 0) => Date.parse(iso) + plusMs;
const plan = (over: { event?: Record<string, unknown> | undefined; ticket?: Record<string, unknown> | undefined; nowMs?: number; createdAtMs?: number } = {}) =>
  planCheckIn({ event: "event" in over ? over.event : event, ticket: "ticket" in over ? over.ticket : ticket, createdAtMs: over.createdAtMs ?? createdAtMs, nowMs: over.nowMs ?? at(START, HOUR) });

describe("planCheckIn", () => {
  it("a confirmed ticket of a published event, inside the window, may check in (and names its tier)", () => {
    expect(plan()).toEqual({ ok: true, tierId: "t1" });
  });

  it("the window opens 3 hours before the start and closes at the end, both edges included", () => {
    expect(CHECK_IN_LEAD_HOURS).toBe(3);
    expect(plan({ nowMs: at(START, -3 * HOUR) }).ok).toBe(true);
    expect(plan({ nowMs: at(END) }).ok).toBe(true);
    expect(plan({ nowMs: at(START, -3 * HOUR - 1) })).toMatchObject({ ok: false, result: "outside_window", error: "Check-in opens 3 hours before the event starts" });
    expect(plan({ nowMs: at(END, 1) })).toMatchObject({ ok: false, result: "outside_window", error: "Check-in is closed: the event has ended" });
  });

  it("times are compared as instants, so a stored time with or without milliseconds works", () => {
    expect(plan({ event: { ...event, startsAt: "2030-06-15T12:00:00Z", endsAt: "2030-06-15T16:00:00Z" }, nowMs: at(START, -3 * HOUR) }).ok).toBe(true);
  });

  it("every kind of 'not a real ticket' gives the SAME answer, so nothing about payments leaks", () => {
    const expected = { ok: false, status: 409, result: "not_valid", error: CHECK_IN_MESSAGES.not_valid };
    expect(plan({ ticket: undefined })).toEqual(expected);
    for (const status of ["held", "cancelled", "refund_pending", "refunded", "weird", undefined]) expect(plan({ ticket: { ...ticket, status } }), String(status)).toEqual(expected);
    for (const status of ["draft", "recalled", undefined]) expect(plan({ event: { ...event, status } }), String(status)).toEqual(expected);
    expect(plan({ event: undefined })).toEqual(expected);
  });

  it("an old code of a re-bought ticket (another createdAt) is not valid", () => {
    expect(plan({ createdAtMs: createdAtMs - 1 })).toMatchObject({ ok: false, result: "not_valid" });
    expect(plan({ ticket: { ...ticket, createdAt: "2030-06-02T08:00:00.000Z" } })).toMatchObject({ ok: false, result: "not_valid" });
    expect(plan({ ticket: { ...ticket, createdAt: undefined } })).toMatchObject({ ok: false, result: "not_valid" });
  });

  it("a ticket already checked in says so, with the time of the first check-in", () => {
    const used = { ...ticket, checkedInAt: "2030-06-15T11:30:00.000Z" };
    expect(plan({ ticket: used })).toEqual({ ok: false, status: 409, result: "already_used", error: CHECK_IN_MESSAGES.already_used, checkedInAt: "2030-06-15T11:30:00.000Z" });
  });

  it("'already used' wins over the window (a used ticket scanned after the event says used), but not over 'not valid'", () => {
    const used = { ...ticket, checkedInAt: "2030-06-15T11:30:00.000Z" };
    expect(plan({ ticket: used, nowMs: at(END, 5 * HOUR) })).toMatchObject({ result: "already_used" });
    expect(plan({ ticket: { ...used, status: "refund_pending" } })).toMatchObject({ result: "not_valid" });
    expect(plan({ ticket: used, event: { ...event, status: "recalled" } })).toMatchObject({ result: "not_valid" });
  });

  it("an event without readable times is not valid rather than a crash", () => {
    expect(plan({ event: { ...event, startsAt: "soon" } })).toMatchObject({ ok: false, result: "not_valid" });
    expect(plan({ event: { status: "published" } })).toMatchObject({ ok: false, result: "not_valid" });
  });
});

describe("parseCheckInBody", () => {
  it("takes the code from {code}", () => {
    expect(parseCheckInBody(JSON.stringify({ code: "v1.a.b.c.d" }))).toBe("v1.a.b.c.d");
  });
  it("anything else is null", () => {
    for (const body of [undefined, "", "not json", "null", "[]", "5", '"text"', "{}", '{"code":5}', '{"code":""}', '{"code":null}', '{"cod":"x"}']) {
      expect(parseCheckInBody(body), String(body)).toBeNull();
    }
  });
});

describe("checkInItems", () => {
  const items = checkInItems({ eventId: "e1", userId: "u1", tierId: "t1", scannerId: "s1", now: "2030-06-15T12:30:00.000Z" });

  it("keeps the three items in the order CHECK_IN_ITEM names", () => {
    expect(items).toHaveLength(3);
    expect(items[CHECK_IN_ITEM.ticket]!.Update).toBeDefined();
    expect(items[CHECK_IN_ITEM.tier]!.Update).toBeDefined();
    expect(items[CHECK_IN_ITEM.event]!.ConditionCheck).toBeDefined();
  });

  it("ticket: only a confirmed ticket that was not checked in yet; records when and by whom", () => {
    const u = items[CHECK_IN_ITEM.ticket]!.Update!;
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(u.UpdateExpression).toBe("SET #checkedInAt = :now, #checkedInBy = :scanner");
    expect(u.ConditionExpression).toBe("#status = :confirmed AND attribute_not_exists(#checkedInAt)");
    expect(u.ExpressionAttributeValues).toEqual({ ":confirmed": "confirmed", ":now": "2030-06-15T12:30:00.000Z", ":scanner": "s1" });
  });

  it("tier: one more checked in (starting from 0 on a tier made before Step 9), and the tier must exist", () => {
    const u = items[CHECK_IN_ITEM.tier]!.Update!;
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(u.UpdateExpression).toBe("SET #checkedIn = if_not_exists(#checkedIn, :zero) + :one");
    expect(u.ConditionExpression).toBe("attribute_exists(#pk)");
    expect(u.ExpressionAttributeValues).toEqual({ ":zero": 0, ":one": 1 });
  });

  it("event: still published (nothing is written)", () => {
    const c = items[CHECK_IN_ITEM.event]!.ConditionCheck!;
    expect(c.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(c.ConditionExpression).toBe("#status = :published");
  });

  it("uses no bare reserved word, no unused alias, and no undefined value", () => {
    for (const item of items) {
      const body = (item.Update ?? item.ConditionCheck)!;
      const text = `${"UpdateExpression" in body ? body.UpdateExpression : ""} ${body.ConditionExpression}`;
      expect(unaliasedReserved(body.ConditionExpression!), body.ConditionExpression).toEqual([]);
      if ("UpdateExpression" in body) expect(unaliasedReserved(body.UpdateExpression!), body.UpdateExpression).toEqual([]);
      for (const alias of Object.keys(body.ExpressionAttributeNames ?? {})) expect(text, alias).toContain(alias);
      for (const value of Object.values(body.ExpressionAttributeValues ?? {})) expect(value).not.toBeUndefined();
    }
  });
});

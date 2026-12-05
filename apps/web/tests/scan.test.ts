import { describe, expect, it } from "vitest";
import type { EventCard } from "../src/api/types";
import { cameraProblem, canCheckIn, isOpenForCheckIn, isRepeatScan, noConnectionOutcome, openEvents, REPEAT_IGNORE_MS, scanOrgIds, scanOutcome } from "../src/lib/scan";

const START = "2030-06-15T12:00:00.000Z";
const END = "2030-06-15T16:00:00.000Z";
const HOUR = 3_600_000;
const at = (iso: string, plusMs = 0) => Date.parse(iso) + plusMs;
const card = (over: Partial<EventCard> = {}): EventCard => ({
  eventId: "e1",
  orgId: "o1",
  orgName: "Org",
  title: "Gala",
  location: "Baguio",
  startsAt: START,
  endsAt: END,
  visibility: "public",
  status: "published",
  soldOut: false,
  fromPriceCents: 0,
  earlyBirdActive: false,
  coverUrl: null,
  ...over,
});

describe("who may scan", () => {
  it("events.checkin or events.manage, nothing else", () => {
    expect(canCheckIn({ permissions: ["events.checkin"] })).toBe(true);
    expect(canCheckIn({ permissions: ["events.manage"] })).toBe(true);
    expect(canCheckIn({ permissions: ["dashboard.view", "members.review", "events.recall"] })).toBe(false);
    expect(canCheckIn({ permissions: [] })).toBe(false);
  });

  it("lists each org once, only the orgs where the user may scan", () => {
    const memberships = [
      { orgId: "a", permissions: ["events.checkin"] },
      { orgId: "b", permissions: [] },
      { orgId: "a", permissions: ["events.manage"] },
      { orgId: "c", permissions: ["events.manage", "events.checkin"] },
    ];
    expect(scanOrgIds(memberships)).toEqual(["a", "c"]);
    expect(scanOrgIds([])).toEqual([]);
  });
});

describe("which events the picker offers", () => {
  it("only a published event, from 3 hours before the start until the end, edges included", () => {
    expect(isOpenForCheckIn(card(), at(START, -3 * HOUR))).toBe(true);
    expect(isOpenForCheckIn(card(), at(START, HOUR))).toBe(true);
    expect(isOpenForCheckIn(card(), at(END))).toBe(true);
    expect(isOpenForCheckIn(card(), at(START, -3 * HOUR - 1))).toBe(false);
    expect(isOpenForCheckIn(card(), at(END, 1))).toBe(false);
    for (const status of ["draft", "recalled"] as const) expect(isOpenForCheckIn(card({ status }), at(START, HOUR)), status).toBe(false);
  });

  it("keeps the open ones, each once, soonest first", () => {
    const now = at(START, HOUR);
    const later = card({ eventId: "later", startsAt: "2030-06-15T13:00:00.000Z", endsAt: "2030-06-15T18:00:00.000Z" });
    const tooFar = card({ eventId: "far", startsAt: "2030-06-16T12:00:00.000Z", endsAt: "2030-06-16T16:00:00.000Z" });
    const ended = card({ eventId: "ended", startsAt: "2030-06-14T12:00:00.000Z", endsAt: "2030-06-14T16:00:00.000Z" });
    const draft = card({ eventId: "draft", status: "draft" });
    const result = openEvents([later, tooFar, card(), ended, draft, card()], now);
    expect(result.map((e) => e.eventId)).toEqual(["e1", "later"]);
  });
});

describe("scanOutcome", () => {
  it("a good scan is green and has nothing more to say", () => {
    expect(scanOutcome(200, { result: "ok", checkedInAt: START })).toEqual({ ok: true, title: "Checked in", detail: null });
  });

  it("every refusal is red with its own title", () => {
    expect(scanOutcome(409, { result: "not_valid", error: "Not a valid ticket" })).toEqual({ ok: false, title: "Not a valid ticket", detail: null });
    expect(scanOutcome(400, { result: "invalid_code", error: "Not a valid code" })).toEqual({ ok: false, title: "Not a valid code", detail: null });
    expect(scanOutcome(409, { result: "wrong_event", error: "x" })).toEqual({ ok: false, title: "Wrong event", detail: "This ticket is for a different event" });
    expect(scanOutcome(403, { result: "forbidden", error: "You are not allowed to check people in for this event" })).toEqual({
      ok: false,
      title: "Not allowed",
      detail: "You are not allowed to check people in for this event",
    });
  });

  it("outside the window explains why with the API's own sentence", () => {
    expect(scanOutcome(409, { result: "outside_window", error: "Check-in is closed: the event has ended" })).toEqual({
      ok: false,
      title: "Not open for check-in",
      detail: "Check-in is closed: the event has ended",
    });
  });

  it("an used ticket says when it was checked in", () => {
    const outcome = scanOutcome(409, { result: "already_used", error: "x", checkedInAt: START });
    expect(outcome.ok).toBe(false);
    expect(outcome.title).toBe("Already used");
    expect(outcome.detail).toMatch(/^Checked in .+/);
    expect(scanOutcome(409, { result: "already_used", error: "x" })).toEqual({ ok: false, title: "Already used", detail: null });
  });

  it("other answers are red too: no event, busy, anything else, and a body that is not JSON", () => {
    expect(scanOutcome(404, { error: "Event not found" })).toMatchObject({ ok: false, title: "Event not found" });
    expect(scanOutcome(503, { error: "Please try again." })).toMatchObject({ ok: false, title: "Please scan again" });
    expect(scanOutcome(500, { error: "Check-in is not available right now" })).toEqual({ ok: false, title: "Something went wrong", detail: "Check-in is not available right now" });
    expect(scanOutcome(502, null)).toEqual({ ok: false, title: "Something went wrong", detail: "Request failed (502)" });
  });

  it("a lost connection is red and says the scan may or may not have been saved", () => {
    expect(noConnectionOutcome.ok).toBe(false);
    expect(noConnectionOutcome.detail).toMatch(/scan it again/);
  });
});

describe("isRepeatScan", () => {
  it("ignores the same code for a moment after 'Scan next', never another code", () => {
    const last = { code: "v1.a", at: 10_000 };
    expect(isRepeatScan(last, "v1.a", 10_000 + REPEAT_IGNORE_MS - 1)).toBe(true);
    expect(isRepeatScan(last, "v1.a", 10_000 + REPEAT_IGNORE_MS)).toBe(false);
    expect(isRepeatScan(last, "v1.b", 10_001)).toBe(false);
    expect(isRepeatScan(null, "v1.a", 10_001)).toBe(false);
  });
});

describe("cameraProblem", () => {
  it("says what to do, whatever the browser's error looks like", () => {
    expect(cameraProblem(Object.assign(new Error("Permission denied"), { name: "NotAllowedError" }))).toMatch(/blocked/);
    expect(cameraProblem("Camera not found.")).toMatch(/No camera/);
    expect(cameraProblem(new Error("boom"))).toMatch(/could not start/);
    expect(cameraProblem(undefined)).toMatch(/could not start/);
  });
});

import { describe, expect, it } from "vitest";
import { canOpenEvent } from "../../../src/lib/events/event-access";

const base = { status: "published", visibility: "public", canManage: false, isMember: false, hasTicket: false };

describe("canOpenEvent", () => {
  it("managers open every status", () => {
    for (const status of ["draft", "published", "recalled"]) expect(canOpenEvent({ ...base, status, canManage: true })).toBe(true);
  });
  it("a published event: everyone, except members-only needs an active member", () => {
    expect(canOpenEvent(base)).toBe(true);
    expect(canOpenEvent({ ...base, visibility: "both" })).toBe(true);
    expect(canOpenEvent({ ...base, visibility: "members" })).toBe(false);
    expect(canOpenEvent({ ...base, visibility: "members", isMember: true })).toBe(true);
  });
  it("a draft is for managers only", () => {
    expect(canOpenEvent({ ...base, status: "draft", hasTicket: true, isMember: true })).toBe(false);
  });
  it("a recalled event is open to ticket holders only, whatever its visibility", () => {
    expect(canOpenEvent({ ...base, status: "recalled" })).toBe(false);
    expect(canOpenEvent({ ...base, status: "recalled", isMember: true })).toBe(false);
    expect(canOpenEvent({ ...base, status: "recalled", hasTicket: true })).toBe(true);
    expect(canOpenEvent({ ...base, status: "recalled", visibility: "members", hasTicket: true })).toBe(true);
  });
});
import { describe, expect, it } from "vitest";
import { signTicketCode, verifyTicketCode } from "../../../src/lib/tickets/qr-code";

const KEY = "k".repeat(44);
const OTHER_KEY = "o".repeat(44);
const parts = { eventId: "5b1f8f0e-1111-4222-8333-444455556666", userId: "9a7c2d10-aaaa-4bbb-8ccc-ddddeeeeffff", createdAtMs: Date.parse("2030-06-15T12:00:00.123Z") };

describe("signTicketCode", () => {
  it("makes v1.<event>.<user>.<time in base36>.<22 character signature> and nothing else", () => {
    const code = signTicketCode(KEY, parts);
    const pieces = code.split(".");
    expect(pieces).toHaveLength(5);
    expect(pieces.slice(0, 4)).toEqual(["v1", parts.eventId, parts.userId, parts.createdAtMs.toString(36)]);
    expect(pieces[4]).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(code.length).toBeLessThan(150);
  });

  it("is the same code every time for the same ticket (a static code)", () => {
    expect(signTicketCode(KEY, parts)).toBe(signTicketCode(KEY, parts));
  });

  it("a re-bought ticket (a later createdAt) gets a different code", () => {
    expect(signTicketCode(KEY, { ...parts, createdAtMs: parts.createdAtMs + 1 })).not.toBe(signTicketCode(KEY, parts));
  });

  it("another key gives another signature", () => {
    expect(signTicketCode(OTHER_KEY, parts)).not.toBe(signTicketCode(KEY, parts));
  });

  it("refuses a missing or short key", () => {
    expect(() => signTicketCode("", parts)).toThrow(/key/);
    expect(() => signTicketCode("short", parts)).toThrow(/key/);
    expect(() => signTicketCode(undefined as unknown as string, parts)).toThrow(/key/);
  });

  it("refuses ids with characters that would break the format, and a bad time", () => {
    expect(() => signTicketCode(KEY, { ...parts, eventId: "a.b" })).toThrow(/id/);
    expect(() => signTicketCode(KEY, { ...parts, userId: "" })).toThrow(/id/);
    expect(() => signTicketCode(KEY, { ...parts, userId: "x".repeat(65) })).toThrow(/id/);
    expect(() => signTicketCode(KEY, { ...parts, createdAtMs: Number.NaN })).toThrow(/time/);
    expect(() => signTicketCode(KEY, { ...parts, createdAtMs: -1 })).toThrow(/time/);
    expect(() => signTicketCode(KEY, { ...parts, createdAtMs: 1.5 })).toThrow(/time/);
  });
});

describe("verifyTicketCode", () => {
  it("reads back what was signed", () => {
    expect(verifyTicketCode(KEY, signTicketCode(KEY, parts))).toEqual(parts);
  });

  it("an old code still reads back as the OLD purchase time (the caller compares it with the ticket)", () => {
    const old = signTicketCode(KEY, parts);
    const newer = signTicketCode(KEY, { ...parts, createdAtMs: parts.createdAtMs + 5000 });
    expect(verifyTicketCode(KEY, old)?.createdAtMs).toBe(parts.createdAtMs);
    expect(verifyTicketCode(KEY, newer)?.createdAtMs).toBe(parts.createdAtMs + 5000);
  });

  it("refuses a code made with another key", () => {
    expect(verifyTicketCode(OTHER_KEY, signTicketCode(KEY, parts))).toBeNull();
  });

  it("refuses a code with any part changed", () => {
    const [v, e, u, t, m] = signTicketCode(KEY, parts).split(".") as [string, string, string, string, string];
    const other = signTicketCode(KEY, { ...parts, eventId: "11111111-1111-4111-8111-111111111111", userId: "22222222-2222-4222-8222-222222222222" }).split(".");
    expect(verifyTicketCode(KEY, [v, other[1], u, t, m].join("."))).toBeNull();
    expect(verifyTicketCode(KEY, [v, e, other[2], t, m].join("."))).toBeNull();
    expect(verifyTicketCode(KEY, [v, e, u, (parts.createdAtMs + 1).toString(36), m].join("."))).toBeNull();
    expect(verifyTicketCode(KEY, [v, e, u, t, `${m.slice(0, 21)}${m.endsWith("A") ? "B" : "A"}`].join("."))).toBeNull();
    expect(verifyTicketCode(KEY, ["v2", e, u, t, m].join("."))).toBeNull();
  });

  it("refuses anything that is not shaped like a code, without throwing", () => {
    const good = signTicketCode(KEY, parts);
    const bad = [undefined, null, 5, {}, "", "garbage", "v1.a.b.c", `${good}.x`, good.slice(0, -1), `${good}A`, good.toUpperCase(), `${good} `, " " + good, "v1....", "x".repeat(301)];
    for (const input of bad) expect(verifyTicketCode(KEY, input), String(input)).toBeNull();
  });

  it("a signature of the wrong length is refused (never reaches the constant-time compare)", () => {
    const [v, e, u, t] = signTicketCode(KEY, parts).split(".");
    expect(verifyTicketCode(KEY, [v, e, u, t, "short"].join("."))).toBeNull();
    expect(verifyTicketCode(KEY, [v, e, u, t, "A".repeat(23)].join("."))).toBeNull();
  });

  it("a missing or short key is a configuration fault, not a bad code", () => {
    expect(() => verifyTicketCode("", "anything")).toThrow(/key/);
  });
});

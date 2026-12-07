import { describe, expect, it } from "vitest";
import { PAYMENT_STARTS_PER_DAY, paymentLimitError, paymentLimitUpdate, phDay } from "../../../src/lib/payments/payment-limit";

const NOW = "2026-12-06T03:00:00.000Z"; // 11:00 in Manila on 6 December

describe("phDay", () => {
  it("is the Manila calendar day: the day turns at 16:00 UTC", () => {
    expect(phDay("2026-12-06T15:59:59.999Z")).toBe("2026-12-06");
    expect(phDay("2026-12-06T16:00:00.000Z")).toBe("2026-12-07");
  });

  it("an early-morning UTC time is already the same Manila day", () => {
    expect(phDay("2026-12-05T16:00:00.000Z")).toBe("2026-12-06");
    expect(phDay(NOW)).toBe("2026-12-06");
  });

  it("crosses a year end the same way", () => {
    expect(phDay("2026-12-31T16:30:00.000Z")).toBe("2027-01-01");
  });
});

describe("paymentLimitUpdate", () => {
  it("counts an event's starts in the student's partition, under that event and Manila day", () => {
    const { Update } = paymentLimitUpdate({ userId: "ana", scope: { kind: "event", eventId: "e1" }, now: NOW }) as { Update: Record<string, unknown> };
    expect(Update.Key).toEqual({ PK: "USER#ana", SK: "PAYLIMIT#EVENT#e1#2026-12-06" });
  });

  it("counts an org's fee starts under the org", () => {
    const { Update } = paymentLimitUpdate({ userId: "ana", scope: { kind: "org", orgId: "o1" }, now: NOW }) as { Update: Record<string, unknown> };
    expect(Update.Key).toEqual({ PK: "USER#ana", SK: "PAYLIMIT#ORG#o1#2026-12-06" });
  });

  it("a start at 16:00 UTC goes on the next day's counter", () => {
    const { Update } = paymentLimitUpdate({ userId: "ana", scope: { kind: "event", eventId: "e1" }, now: "2026-12-06T16:00:00.000Z" }) as { Update: Record<string, unknown> };
    expect(Update.Key).toEqual({ PK: "USER#ana", SK: "PAYLIMIT#EVENT#e1#2026-12-07" });
  });

  it("adds one from zero, allows it only below the limit, and expires two days later", () => {
    const { Update } = paymentLimitUpdate({ userId: "ana", scope: { kind: "event", eventId: "e1" }, now: NOW }) as { Update: Record<string, unknown> };
    expect(Update.UpdateExpression).toBe("SET #count = if_not_exists(#count, :zero) + :one, #ttl = :ttl");
    expect(Update.ConditionExpression).toBe("attribute_not_exists(#count) OR #count < :max");
    expect(Update.ExpressionAttributeValues).toEqual({
      ":zero": 0,
      ":one": 1,
      ":max": 2,
      ":ttl": Date.parse(NOW) / 1000 + 2 * 24 * 60 * 60,
    });
  });

  it("the limit is 2 a day", () => {
    expect(PAYMENT_STARTS_PER_DAY).toBe(2);
  });
});

describe("paymentLimitError", () => {
  it("names the event or the org's membership fee", () => {
    expect(paymentLimitError({ kind: "event", eventId: "e1" })).toBe("You can start at most 2 payments for this event per day. Try again tomorrow.");
    expect(paymentLimitError({ kind: "org", orgId: "o1" })).toBe("You can start at most 2 payments for this org's membership fee per day. Try again tomorrow.");
  });
});

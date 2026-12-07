import { TABLE } from "../core/db";
import type { TransactItem } from "../core/ddb-types";
import { paymentLimitKey } from "../core/keys";

// A student may START at most this many payments a Philippine calendar day for one event, for tickets, and for one org, for
// the membership fee. A start is a new payment with a new PayMongo page. Paying again for the same hold or fee reuses the
// page and does not count. It stops endless cycles of pay, refund and pay again, because a start can be refused but money
// already arriving cannot.
export const PAYMENT_STARTS_PER_DAY = 2;

// What the counter counts: the payments for one event, or the fee payments of one org.
export type PaymentLimitScope = { kind: "event"; eventId: string } | { kind: "org"; orgId: string };

// The counter lives two days, so a day's item is still there for the whole Philippine day it counts.
const LIMIT_TTL_SECONDS = 2 * 24 * 60 * 60;
const PH_OFFSET_MS = 8 * 60 * 60 * 1000;

// The Philippine calendar day of a UTC ISO time, at UTC+8 with no daylight saving, as YYYY-MM-DD.
// 15:59:59 UTC on 6 December is still 6 December in Manila, and 16:00:00 UTC is 7 December.
export const phDay = (now: string): string => new Date(Date.parse(now) + PH_OFFSET_MS).toISOString().slice(0, 10);

// One more start on today's counter; refused (ConditionalCheckFailed) when today already has PAYMENT_STARTS_PER_DAY.
// An item of the same transaction that creates the payment, so a start is counted exactly when it happens.
// No status and no GSI keys: the stream filters and every list ignore it. "count" is not reserved; aliased anyway.
export const paymentLimitUpdate = (p: { userId: string; scope: PaymentLimitScope; now: string }): TransactItem => ({
  Update: {
    TableName: TABLE,
    Key: paymentLimitKey(p.userId, p.scope.kind === "event" ? `EVENT#${p.scope.eventId}` : `ORG#${p.scope.orgId}`, phDay(p.now)),
    UpdateExpression: "SET #count = if_not_exists(#count, :zero) + :one, #ttl = :ttl",
    ConditionExpression: "attribute_not_exists(#count) OR #count < :max",
    ExpressionAttributeNames: { "#count": "count", "#ttl": "ttl" },
    ExpressionAttributeValues: {
      ":zero": 0,
      ":one": 1,
      ":max": PAYMENT_STARTS_PER_DAY,
      ":ttl": Math.floor(Date.parse(p.now) / 1000) + LIMIT_TTL_SECONDS,
    },
  },
});

// The 429 answer when today's starts are used up.
export const paymentLimitError = (scope: PaymentLimitScope): string =>
  scope.kind === "event"
    ? `You can start at most ${PAYMENT_STARTS_PER_DAY} payments for this event per day. Try again tomorrow.`
    : `You can start at most ${PAYMENT_STARTS_PER_DAY} payments for this org's membership fee per day. Try again tomorrow.`;

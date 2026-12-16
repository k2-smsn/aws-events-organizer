import { describe, expect, it } from "vitest";
import { eventTierUpdate, tierUpdate } from "../../src/lib/events/draft-event";
import { recallItems } from "../../src/lib/events/event-recall";
import { jobDoneUpdate, recallCancelItems, refundPendingUpdate, ticketsQuery } from "../../src/lib/events/recall-rules";
import { expiredHoldsQuery, releaseHoldItems } from "../../src/lib/tickets/hold-release";
import { claimItems } from "../../src/lib/tickets/ticket-claim";
import { releaseTierSlot } from "../../src/lib/events/tier-counters";
import { soldOutSyncInput } from "../../src/lib/events/sold-out";
import { cancelFreeItems } from "../../src/lib/tickets/ticket-cancel";
import { checkInItems } from "../../src/lib/tickets/check-in";
import { ttlReleaseItems } from "../../src/lib/tickets/ttl-release";
import { markReadUpdate, notificationPut, notificationsQuery } from "../../src/lib/notifications/notification-items";
import { ticketConfirmedText } from "../../src/lib/notifications/notification-rules";
import { confirmItems, needsRefundItems } from "../../src/lib/payments/payment-items";
import { myPaymentsQuery } from "../../src/lib/payments/my-payments";
import { claimUpdate, membershipRefundedItems, paymentOnlyRefundedItems, refundFailedUpdate, requeueClaimUpdate, staleClaimsQuery } from "../../src/lib/payments/refund-items";
import { applyPut, decideMembershipItems, membershipConfirmItems, REMOVE_ITEM, removeMemberItems, renewItems, selfRefundItems } from "../../src/lib/membership/membership-items";
import { reminderItems, ticketsToRemindQuery, upcomingEventsQuery } from "../../src/lib/notifications/reminder-items";
import { endedMembersQuery, endedTermsQuery, expiryNoteItems, termDoneUpdate } from "../../src/lib/membership/membership-expiry-items";
import { recallRefundItems, saleRefundedItems, studentRefundItems } from "../../src/lib/payments/refund-items";
import { imageTargetOf, removeImageUpdate, setImageUpdate } from "../../src/lib/images/image-upload";
import { logItem, orgLogsQuery } from "../../src/lib/orgs/activity-log";
import { moneyItems, moneyLinesQuery } from "../../src/lib/payments/money-ledger";
import { deactivateUpdate, orgNotInactiveCheck, reactivateUpdate, upcomingOrgEventsQuery } from "../../src/lib/orgs/org-deactivation";
import { TERM_PROJECTION } from "../../src/lib/membership/membership";
import { paymentLimitUpdate } from "../../src/lib/payments/payment-limit";
import type { TransactItem } from "../../src/lib/core/ddb-types";
import { memberDeleteItems, ticketDelete, tombstonePut, userIndexQuery, userPartitionQuery } from "../../src/lib/account/account-deletion";
import { notDeletedCheck } from "../../src/lib/account/account-guard";
import { lockPut, scanKeysPage } from "../../src/lib/account/demo-reset";
import { holdersQuery, tiersQuery } from "../../src/lib/events/attendance";
import { RESERVED_WORDS, unaliasedReserved } from "../helpers/reserved-words";

// DynamoDB rejects an expression that uses a reserved word, such as capacity, status, name, ttl or type, as a bare attribute
// name with a ValidationException, which the handlers answer with 500. Every expression a lib helper builds is scanned here,
// so such a mistake fails the tests instead of production.
const expressionsOf = (item: Record<string, unknown> | undefined): string[] => {
  if (!item) return [];
  const out: string[] = [];
  for (const key of ["UpdateExpression", "ConditionExpression"]) {
    const value = item[key];
    if (typeof value === "string") out.push(value);
  }
  return out;
};

describe("reserved words", () => {
  it("the guard itself works", () => {
    expect(RESERVED_WORDS.has("CAPACITY")).toBe(true);
    expect(RESERVED_WORDS.has("STATUS")).toBe(true);
    expect(RESERVED_WORDS.size).toBeGreaterThan(500);
    expect(unaliasedReserved("taken < capacity")).toEqual(["capacity"]);
    expect(unaliasedReserved("#taken < #capacity")).toEqual([]);
    expect(unaliasedReserved("attribute_not_exists(PK) OR #status IN (:a, :b)")).toEqual([]);
    expect(unaliasedReserved("SET taken = taken + :one")).toEqual([]);
    expect(unaliasedReserved("SET name = :n")).toEqual(["name"]);
  });

  it("claim transaction expressions use no bare reserved word", () => {
    const items = claimItems({ eventId: "e", orgId: "o", userId: "u", tierId: "t", startsAt: "s", endsAt: "e", eventTitle: "t", pricePaidCents: 0, now: "n" });
    for (const item of items) {
      const body = (item.Update ?? item.Put ?? item.ConditionCheck) as Record<string, unknown>;
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
    }
  });

  it("paid (hold) claim transaction expressions use no bare reserved word", () => {
    const hold = { expiresAt: "e", ttl: 1, refundableUntil: null };
    const items = claimItems({ eventId: "e", orgId: "o", userId: "u", tierId: "t", startsAt: "s", endsAt: "e", eventTitle: "t", pricePaidCents: 100, now: "n", hold });
    for (const item of items) {
      const body = (item.Update ?? item.Put ?? item.ConditionCheck) as Record<string, unknown>;
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
    }
  });

  it("hold release transaction and expired-hold query use no bare reserved word", () => {
    for (const item of releaseHoldItems("e", { userId: "u", tierId: "t", holdExpiresAt: "x" })) {
      const body = (item.Update ?? item.Delete) as Record<string, unknown>;
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
    }
    const q = expiredHoldsQuery("e", "t", "n");
    for (const expression of [q.KeyConditionExpression, q.FilterExpression, q.ProjectionExpression]) expect(unaliasedReserved(expression as string), expression).toEqual([]);
  });

  it("stream-backstop release transaction uses no bare reserved word", () => {
    for (const item of ttlReleaseItems({ eventId: "e", userId: "u", tierId: "t", holdExpiresAt: "x" }, 1)) {
      const body = (item.Update ?? item.Put) as Record<string, unknown>;
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
    }
  });

  it("cancel transaction expressions use no bare reserved word", () => {
    for (const item of cancelFreeItems({ eventId: "e", userId: "u", tierId: "t", now: "n" })) {
      const body = (item.Update ?? item.ConditionCheck) as Record<string, unknown>;
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
    }
  });

  it("recall transaction (event update + job item) uses no bare reserved word", () => {
    for (const item of recallItems({ eventId: "e", orgId: "o", recalledBy: "u", reason: "reason", now: "2030-01-01T00:00:00.000Z" })) {
      const body = (item.Update ?? item.Put) as Record<string, unknown>;
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
    }
  });

  it("recall processing expressions use no bare reserved word", () => {
    const inputs: Record<string, unknown>[] = [
      refundPendingUpdate({ eventId: "e", userId: "u", now: "n" }) as unknown as Record<string, unknown>,
      jobDoneUpdate({ eventId: "e", counts: { released: 0, cancelled: 0, refundPending: 0, skipped: 0, failed: 0 }, now: "2030-01-01T00:00:00.000Z" }) as unknown as Record<string, unknown>,
    ];
    for (const item of recallCancelItems({ eventId: "e", userId: "u", tierId: "t", now: "n" })) inputs.push(item.Update as unknown as Record<string, unknown>);
    for (const input of inputs) for (const expression of expressionsOf(input)) expect(unaliasedReserved(expression), expression).toEqual([]);
    const q = ticketsQuery("e");
    for (const expression of [q.KeyConditionExpression, q.ProjectionExpression]) expect(unaliasedReserved(expression as string), expression).toEqual([]);
  });

  it("sold-out sync update uses no bare reserved word", () => {
    for (const flag of [true, false]) {
      for (const expression of expressionsOf(soldOutSyncInput("e", flag) as unknown as Record<string, unknown>)) expect(unaliasedReserved(expression), expression).toEqual([]);
    }
  });

  it("tier slot release uses no bare reserved word", () => {
    for (const expression of expressionsOf(releaseTierSlot("e", "t").Update as unknown as Record<string, unknown>)) expect(unaliasedReserved(expression), expression).toEqual([]);
  });

  it("draft tier-change expressions use no bare reserved word", () => {
    const draft = { eventId: "e", title: "Gala", startsAt: "s", visibility: "public" as const, updatedAt: "u", tiers: [] };
    const items = [
      eventTierUpdate(draft, [], "now"),
      eventTierUpdate(draft, [], "now", "both"),
      tierUpdate("e", "t", { nonMemberPriceCents: 1 }, "now", { name: "n", capacity: 1 }),
      tierUpdate("e", "t", {}, "now"),
    ];
    for (const item of items) for (const expression of expressionsOf(item.Update as Record<string, unknown>)) expect(unaliasedReserved(expression), expression).toEqual([]);
  });

  it("the daily payment-start counter uses no bare reserved word and no unused alias", () => {
    for (const scope of [{ kind: "event", eventId: "e" }, { kind: "org", orgId: "o" }] as const) {
      const body = paymentLimitUpdate({ userId: "u", scope, now: "2026-12-06T03:00:00.000Z" }).Update as unknown as Record<string, unknown> & { ExpressionAttributeNames: Record<string, string> };
      const text = expressionsOf(body).join(" ");
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys(body.ExpressionAttributeNames)) expect(text, alias).toContain(alias);
    }
  });

  it("check-in transaction uses no bare reserved word and no unused alias", () => {
    for (const item of checkInItems({ eventId: "e", userId: "u", tierId: "t", scannerId: "s", now: "n" })) {
      const body = (item.Update ?? item.ConditionCheck) as Record<string, unknown> & { ExpressionAttributeNames: Record<string, string> };
      const text = expressionsOf(body).join(" ");
      for (const expression of expressionsOf(body)) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys(body.ExpressionAttributeNames)) expect(text, alias).toContain(alias);
    }
  });

  it("every transaction of Step 10b (note included) uses no bare reserved word and no unused alias", () => {
    const base = { eventId: "e", userId: "u", now: "n" };
    const groups = [
      cancelFreeItems({ ...base, tierId: "t", eventTitle: "T" }),
      recallCancelItems({ ...base, tierId: "t", eventTitle: "T" }),
      studentRefundItems({ ...base, paymentId: "p", eventTitle: "T", amountCents: 100 }),
      recallRefundItems({ ...base, paymentId: "p", eventTitle: "T", amountCents: 100 }),
      saleRefundedItems({ ...base, paymentId: "p", tierId: "t", eventTitle: "T", amountCents: 100, refundId: "r", refundStatus: "pending" }),
      needsRefundItems({ ...base, paymentId: "p", reason: "no_hold", paymongoPaymentId: "pay", checkoutSessionId: "cs", eventTitle: "T" }),
      releaseHoldItems("e", { userId: "u", tierId: "t", holdExpiresAt: "x" }, [notificationPut({ userId: "u", id: "i", now: "n", text: ticketConfirmedText("t") })]),
    ];
    for (const items of groups) {
      expect(items.some((item) => item.Put)).toBe(true); // each group carries a Put (the note)
      for (const item of items) {
        const body = (item.Update ?? item.Put ?? item.Delete ?? item.ConditionCheck) as Record<string, unknown>;
        const expressions = expressionsOf(body);
        for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
        const names = (body.ExpressionAttributeNames ?? {}) as Record<string, string>;
        for (const alias of Object.keys(names)) expect(expressions.join(" "), alias).toContain(alias);
      }
    }
  });

  it("Step 10d: the membership decision and the hourly reminder (queries, filters and transactions) use no bare reserved word and no unused alias", () => {
    const queries = [upcomingEventsQuery("2030-01-01T00:00:00.000Z"), ticketsToRemindQuery("e", 10)];
    for (const q of queries) {
      const expressions = [q.KeyConditionExpression as string, q.FilterExpression as string];
      const names = q.ExpressionAttributeNames as Record<string, string>;
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys(names)) expect(expressions.join(" "), alias).toContain(alias);
    }
    const groups = [
      decideMembershipItems({ orgId: "o", userId: "u", status: "approved", by: "b", now: "n", feeDue: true, termId: "t", orgName: "O" }),
      decideMembershipItems({ orgId: "o", userId: "u", status: "approved", by: "b", now: "n" }),
      reminderItems({ eventId: "e", userId: "u", eventTitle: "T", startsAt: "s", now: "n" }),
    ];
    for (const items of groups) {
      expect(items.some((item) => item.Put)).toBe(true); // each carries the note
      for (const item of items) {
        const body = (item.Update ?? item.Put) as Record<string, unknown>;
        const expressions = expressionsOf(body);
        for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
        const names = (body.ExpressionAttributeNames ?? {}) as Record<string, string>;
        for (const alias of Object.keys(names)) expect(expressions.join(" "), alias).toContain(alias);
      }
    }
  });

  it("12a: the membership expiry queries and transactions, and Renew, use no bare reserved word and no unused alias", () => {
    const ended = (paidOnly: boolean) => endedMembersQuery({ orgId: "o", termId: "t", paidOnly, limit: 10 });
    for (const q of [endedTermsQuery("2030-01-01T00:00:00.000Z"), ended(true), ended(false)]) {
      const qExpressions = [q.KeyConditionExpression, q.FilterExpression].filter((e): e is string => typeof e === "string");
      for (const expression of qExpressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys(q.ExpressionAttributeNames as Record<string, string>)) expect(qExpressions.join(" "), alias).toContain(alias);
    }
    const items: TransactItem[] = [
      ...expiryNoteItems({ orgId: "o", userId: "u", termId: "t", paidOnly: true, orgName: "O", now: "n" }),
      ...expiryNoteItems({ orgId: "o", userId: "u", termId: "t", paidOnly: false, now: "n" }),
      { Update: termDoneUpdate({ orgId: "o", termId: "t", now: "n" }) },
      ...renewItems({ orgId: "o", userId: "u", termId: "t", now: "n" }),
    ];
    expect(items.some((item) => item.Put)).toBe(true); // carries the note
    for (const item of items) {
      const body = (item.Update ?? item.Put ?? item.ConditionCheck) as Record<string, unknown>;
      const expressions = expressionsOf(body);
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      const names = (body.ExpressionAttributeNames ?? {}) as Record<string, string>;
      for (const alias of Object.keys(names)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });

  it("image set and remove updates (logo and cover) use no bare reserved word and no unused alias", () => {
    const targets = [
      imageTargetOf("POST /orgs/{orgId}/logo", { orgId: "o" })!,
      imageTargetOf("POST /orgs/{orgId}/events/{eventId}/cover", { orgId: "o", eventId: "e" })!,
    ];
    const updates = targets.flatMap((target) => [
      setImageUpdate(target, "n", null, "t"),
      setImageUpdate(target, "n", "o", "t"),
      removeImageUpdate(target, "o", "t"),
    ]);
    for (const u of updates) {
      const expressions = expressionsOf(u as unknown as Record<string, unknown>);
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys(u.ExpressionAttributeNames)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });

  it("inbox note, inbox query and mark-read use no bare reserved word and no unused alias", () => {
    const put = notificationPut({ userId: "u", id: "i", now: "n", text: ticketConfirmedText("t") }).Put as Record<string, unknown>;
    const query = notificationsQuery({ userId: "u", limit: 1 });
    const mark = markReadUpdate({ userId: "u", id: "i", now: "n" });
    const parts = [
      { expressions: expressionsOf(put), names: {} as Record<string, string> },
      { expressions: [query.KeyConditionExpression as string], names: query.ExpressionAttributeNames as Record<string, string> },
      { expressions: expressionsOf(mark as unknown as Record<string, unknown>), names: mark.ExpressionAttributeNames },
    ];
    for (const { expressions, names } of parts) {
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys(names)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });

  it("12b: the activity log entry and the log query use no bare reserved word and no unused alias", () => {
    const put = logItem({ orgId: "o", action: "member.approved", actor: { id: "a" }, now: "n", target: { userId: "u" } }).Put!;
    const query = orgLogsQuery({ orgId: "o", limit: 1 });
    const parts = [
      { expressions: [put.ConditionExpression as string], names: put.ExpressionAttributeNames as Record<string, string> },
      { expressions: [query.KeyConditionExpression as string], names: query.ExpressionAttributeNames as Record<string, string> },
    ];
    for (const { expressions, names } of parts) {
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys(names)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });
});

describe("Step 12c: applying again and removing a member", () => {
  it("use no bare reserved word and no unused alias", () => {
    const parts = [
      applyPut({ orgId: "o", userId: "u", name: "n", email: "e", now: "n", previous: { status: "removed", lastPaymentId: "p", refundRequestedAt: "r" } }),
      applyPut({ orgId: "o", userId: "u", name: "n", email: "e", now: "n", previous: { status: "rejected" } }),
      removeMemberItems({ orgId: "o", userId: "u", roleId: "r", by: "b", now: "n" })[REMOVE_ITEM.member]!.Update,
      removeMemberItems({ orgId: "o", userId: "u", roleId: null, by: "b", now: "n" })[REMOVE_ITEM.member]!.Update,
    ] as Record<string, unknown>[];
    for (const part of parts) {
      const expressions = expressionsOf(part);
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys((part.ExpressionAttributeNames ?? {}) as Record<string, string>)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });
});

describe("Step 12d: deactivating and reactivating an org", () => {
  it("the org updates, the publish check, the events query and the term projection use no bare reserved word and no unused alias", () => {
    const query = upcomingOrgEventsQuery({ orgId: "o", now: "n" });
    const parts = [
      deactivateUpdate({ orgId: "o", by: "b", reason: "r", now: "n" }),
      reactivateUpdate({ orgId: "o", termEndsAt: "t", now: "n" }),
      reactivateUpdate({ orgId: "o", termEndsAt: undefined, now: "n" }),
      orgNotInactiveCheck("o").ConditionCheck,
      { KeyConditionExpression: query.KeyConditionExpression, ProjectionExpression: query.ProjectionExpression, ExpressionAttributeNames: query.ExpressionAttributeNames },
      TERM_PROJECTION,
    ] as Record<string, unknown>[];
    for (const part of parts) {
      const expressions = [...expressionsOf(part), ...["KeyConditionExpression", "ProjectionExpression"].map((k) => part[k]).filter((e): e is string => typeof e === "string")];
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys((part.ExpressionAttributeNames ?? {}) as Record<string, string>)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });
});

describe("Step 12e: fee refunds and the payment history", () => {
  it("the paid updates, the fee refund transactions and the history query use no bare reserved word and no unused alias", () => {
    const query = myPaymentsQuery({ userId: "u", limit: 1 });
    const parts = [
      confirmItems({ paymentId: "p", eventId: "e", userId: "u", tierId: "t", paymongoPaymentId: "pay", checkoutSessionId: "cs", now: "n" })[0]!.Update,
      ...membershipConfirmItems({ paymentId: "p", orgId: "o", userId: "u", termId: "t", termEndsAt: "2030-01-01T00:00:00.000Z", paymongoPaymentId: "pay", checkoutSessionId: "cs", now: "2029-01-01T00:00:00.000Z" }).map((i) => i.Update ?? i.ConditionCheck),
      ...selfRefundItems({ orgId: "o", userId: "u", paymentId: "p", now: "n" }).map((i) => i.Update),
      ...removeMemberItems({ orgId: "o", userId: "u", roleId: null, by: "b", now: "n", refund: { paymentId: "p", amountCents: 100 } }).flatMap((i) => (i.Update ? [i.Update] : [])),
      ...membershipRefundedItems({ paymentId: "p", orgId: "o", userId: "u", amountCents: 100, refundId: "r", refundStatus: "pending", now: "n" }).flatMap((i) => (i.Update ? [i.Update] : [])),
      { KeyConditionExpression: query.KeyConditionExpression, ExpressionAttributeNames: query.ExpressionAttributeNames },
    ] as Record<string, unknown>[];
    for (const part of parts) {
      const expressions = [...expressionsOf(part), ...["KeyConditionExpression"].map((k) => part[k]).filter((e): e is string => typeof e === "string")];
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys((part.ExpressionAttributeNames ?? {}) as Record<string, string>)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });
});

describe("Step 12h: stuck refunds", () => {
  it("the claim, the stale-claim query and re-queue, and the end states use no bare reserved word and no unused alias", () => {
    const n = "2030-01-01T00:00:00.000Z";
    const parts = [
      claimUpdate({ paymentId: "p", now: n, staleBefore: n }),
      requeueClaimUpdate({ paymentId: "p", now: n, staleBefore: n, retryBefore: n }),
      staleClaimsQuery(n),
      refundFailedUpdate({ paymentId: "p", reason: "r", now: n }),
      refundFailedUpdate({ paymentId: "p", reason: "r", now: n, refundId: "x", refundStatus: "failed" }),
      ...paymentOnlyRefundedItems({ paymentId: "p", refundId: "r", refundStatus: "pending", now: n }).map((i) => i.Update),
      ...paymentOnlyRefundedItems({ paymentId: "p", refundId: null, refundStatus: "pending", now: n }).map((i) => i.Update),
    ] as Record<string, unknown>[];
    for (const part of parts) {
      const expressions = [...expressionsOf(part), ...["KeyConditionExpression", "ProjectionExpression"].map((k) => part[k]).filter((e): e is string => typeof e === "string")];
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys((part.ExpressionAttributeNames ?? {}) as Record<string, string>)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });
});
describe("Step 12i: account deletion", () => {
  it("the tombstone, the guard, the ticket and membership deletes and the user queries use no bare reserved word and no unused alias", () => {
    const n = "2030-01-01T00:00:00.000Z";
    const parts = [
      tombstonePut({ userId: "u", by: "u", now: n }),
      notDeletedCheck("u").ConditionCheck,
      ticketDelete({ eventId: "e", userId: "u", status: "confirmed" }),
      ...memberDeleteItems({ member: { orgId: "o", userId: "u", status: "approved" }, actor: { id: "u" }, now: n }).map((i) => i.Delete ?? i.Put),
      ...memberDeleteItems({ member: { orgId: "o", userId: "u", status: "approved", refundRequestedAt: n }, actor: { id: "u" }, now: n }).map((i) => i.Delete ?? i.Put),
      userIndexQuery("u"),
      userPartitionQuery("u"),
    ] as Record<string, unknown>[];
    for (const part of parts) {
      const expressions = [...expressionsOf(part), ...["KeyConditionExpression", "ProjectionExpression"].map((k) => part[k]).filter((e): e is string => typeof e === "string")];
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys((part.ExpressionAttributeNames ?? {}) as Record<string, string>)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });
});
describe("Step 12j: the demo reset", () => {
  it("the lock and the wipe's scan use no bare reserved word and no unused alias", () => {
    const parts = [lockPut("2030-01-01T00:00:00.000Z"), scanKeysPage(), scanKeysPage({ PK: "a", SK: "b" })] as Record<string, unknown>[];
    for (const part of parts) {
      const expressions = [...expressionsOf(part), ...["ProjectionExpression"].map((k) => part[k]).filter((e): e is string => typeof e === "string")];
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys((part.ExpressionAttributeNames ?? {}) as Record<string, string>)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });
});
describe("Step 12k: the org money ledger", () => {
  it("the line, the totals change and the lines query use no bare reserved word and no unused alias", () => {
    const payment = { paymentId: "p", orgId: "o", userId: "u", eventId: "e", amountCents: 100 };
    const parts = [
      ...moneyItems(payment, { flow: "in", now: "n", reason: "no_hold", names: { userName: "a", eventTitle: "b" } }).map((i) => i.Put ?? i.Update),
      ...moneyItems(payment, { flow: "reversed", now: "n" }).map((i) => i.Put ?? i.Update),
      moneyLinesQuery({ orgId: "o", limit: 1 }),
      moneyLinesQuery({ orgId: "o", limit: 1, startKey: { PK: "a", SK: "b" } }),
    ] as Record<string, unknown>[];
    for (const part of parts) {
      const expressions = [...expressionsOf(part), ...["KeyConditionExpression"].map((k) => part[k]).filter((e): e is string => typeof e === "string")];
      expect(expressions.length).toBeGreaterThan(0);
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys((part.ExpressionAttributeNames ?? {}) as Record<string, string>)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });

  it("attendance dashboard queries (Step 15) use no bare reserved word and no unused alias", () => {
    const parts = [tiersQuery("e"), holdersQuery({ eventId: "e", all: false }), holdersQuery({ eventId: "e", all: true, startKey: { PK: "a", SK: "b" } })] as Record<string, unknown>[];
    for (const part of parts) {
      const expressions = ["KeyConditionExpression", "FilterExpression"].map((k) => part[k]).filter((e): e is string => typeof e === "string");
      expect(expressions.length).toBeGreaterThan(0);
      for (const expression of expressions) expect(unaliasedReserved(expression), expression).toEqual([]);
      for (const alias of Object.keys((part.ExpressionAttributeNames ?? {}) as Record<string, string>)) expect(expressions.join(" "), alias).toContain(alias);
    }
  });
});

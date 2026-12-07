import { describe, expect, it } from "vitest";
import { unaliasedReserved } from "../../helpers/reserved-words";
import { CANCEL_ITEM, cancelFreeItems, planCancel } from "../../../src/lib/tickets/ticket-cancel";

const NOW = "2030-01-01T00:00:00.000Z";
const FUTURE = "2030-02-01T00:00:00.000Z";
const PAST = "2029-12-01T00:00:00.000Z";
const published = { status: "published", startsAt: FUTURE };
const freeTicket = { status: "confirmed", pricePaidCents: 0 };

describe("planCancel", () => {
  it("no ticket: 404", () => {
    expect(planCancel(undefined, published, NOW)).toEqual({ action: "refuse", status: 404, error: "Ticket not found" });
  });

  it("a hold is always released (even after the event started or was recalled)", () => {
    const held = { status: "held", pricePaidCents: 10000 };
    expect(planCancel(held, published, NOW)).toEqual({ action: "release" });
    expect(planCancel(held, { status: "recalled", startsAt: PAST }, NOW)).toEqual({ action: "release" });
    expect(planCancel(held, undefined, NOW)).toEqual({ action: "release" });
  });

  it("a confirmed free ticket of a published, not yet started event is cancelled", () => {
    expect(planCancel(freeTicket, published, NOW)).toEqual({ action: "cancel" });
  });

  it("a checked-in ticket (free or paid) can no longer be cancelled, whatever the event says", () => {
    const used = "2030-01-01T00:00:00.000Z";
    const message = "This ticket was already used to check in, so it cannot be cancelled";
    expect(planCancel({ ...freeTicket, checkedInAt: used }, published, NOW)).toEqual({ action: "refuse", status: 409, error: message });
    const paid = { status: "confirmed", pricePaidCents: 5000, paymentId: "p1", refundableUntil: FUTURE, checkedInAt: used };
    expect(planCancel(paid, published, NOW)).toEqual({ action: "refuse", status: 409, error: message });
    expect(planCancel({ ...freeTicket, checkedInAt: used }, { status: "recalled", startsAt: PAST }, NOW)).toEqual({ action: "refuse", status: 409, error: message });
  });

  describe("a confirmed PAID ticket", () => {
    const paid = (over: Record<string, unknown> = {}) => ({ status: "confirmed", pricePaidCents: 5000, paymentId: "p1", refundableUntil: FUTURE, ...over });
    const error = (plan: unknown) => (plan as { error: string }).error;

    it("inside its refund window it is refunded, naming its payment", () => {
      expect(planCancel(paid(), published, NOW)).toEqual({ action: "refund", paymentId: "p1" });
      expect(planCancel(paid({ refundableUntil: NOW }), published, NOW)).toEqual({ action: "refund", paymentId: "p1" });
    });
    it("after the window: 409", () => {
      const plan = planCancel(paid({ refundableUntil: PAST }), published, NOW);
      expect(plan).toMatchObject({ action: "refuse", status: 409 });
      expect(error(plan)).toContain("refund window");
    });
    it("a policy of 'no refunds' (no refundableUntil): 409", () => {
      const plan = planCancel(paid({ refundableUntil: undefined }), published, NOW);
      expect(error(plan)).toContain("not refundable");
    });
    it("without an online payment on record: 409 and a pointer to the organizers", () => {
      expect(error(planCancel(paid({ paymentId: undefined }), published, NOW))).toContain("contact the organizers");
    });
    it("a recalled, unpublished or started event is refused first (a recall refunds by itself)", () => {
      expect(planCancel(paid(), { status: "recalled", startsAt: FUTURE }, NOW)).toMatchObject({ action: "refuse", status: 409 });
      expect(planCancel(paid(), { status: "published", startsAt: PAST }, NOW)).toMatchObject({ action: "refuse", status: 409 });
      expect(planCancel(paid(), undefined, NOW)).toMatchObject({ action: "refuse", status: 404 });
    });
  });

  it("a free ticket of an event that started, was recalled or was unpublished is refused", () => {
    expect(planCancel(freeTicket, { status: "published", startsAt: PAST }, NOW)).toMatchObject({ action: "refuse", status: 409 });
    expect(planCancel(freeTicket, { status: "published", startsAt: NOW }, NOW)).toMatchObject({ action: "refuse", status: 409 });
    expect(planCancel(freeTicket, { status: "recalled", startsAt: FUTURE }, NOW)).toMatchObject({ action: "refuse", status: 409 });
    expect(planCancel(freeTicket, { status: "draft", startsAt: FUTURE }, NOW)).toMatchObject({ action: "refuse", status: 409 });
  });

  it("a confirmed ticket whose event is missing: 404", () => {
    expect(planCancel(freeTicket, undefined, NOW)).toMatchObject({ action: "refuse", status: 404 });
  });

  it("tickets that are already cancelled, refunded or in a refund: 409 with their own message", () => {
    const msg = (status: string) => (planCancel({ status, pricePaidCents: 0 }, published, NOW) as { error: string }).error;
    expect(msg("cancelled")).toContain("already cancelled");
    expect(msg("refunded")).toContain("already refunded");
    expect(msg("refund_pending")).toContain("in progress");
    expect(planCancel({ status: "weird" }, published, NOW)).toMatchObject({ action: "refuse", status: 409 });
  });
});

describe("cancelFreeItems", () => {
  const items = cancelFreeItems({ eventId: "e1", userId: "u1", tierId: "t1", eventTitle: "Gala", now: NOW });

  it("keeps the four items in the order CANCEL_ITEM names", () => {
    expect(items).toHaveLength(4);
    expect(items[CANCEL_ITEM.note].Put).toBeDefined();
    expect(items[CANCEL_ITEM.ticket].Update).toBeDefined();
    expect(items[CANCEL_ITEM.tier].Update).toBeDefined();
    expect(items[CANCEL_ITEM.event].ConditionCheck).toBeDefined();
  });

  it("ticket: confirmed AND free becomes cancelled, with a timestamp", () => {
    const u = items[CANCEL_ITEM.ticket].Update!;
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(u.UpdateExpression).toBe("SET #status = :cancelled, #cancelledAt = :now");
    expect(u.ConditionExpression).toBe("#status = :confirmed AND #price = :zero AND attribute_not_exists(#checkedInAt)");
    expect(u.ExpressionAttributeValues).toEqual({ ":cancelled": "cancelled", ":confirmed": "confirmed", ":zero": 0, ":now": NOW });
  });

  it("tier: gives back taken and sold, never below zero", () => {
    const u = items[CANCEL_ITEM.tier].Update!;
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(u.UpdateExpression).toBe("SET #taken = #taken - :one, #sold = #sold - :one");
    expect(u.ConditionExpression).toBe("#taken >= :one AND #sold >= :one");
  });

  it("event: still published and not started", () => {
    const c = items[CANCEL_ITEM.event].ConditionCheck!;
    expect(c.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(c.ConditionExpression).toBe("#status = :published AND #startsAt > :now");
  });

  it("note: the student's \"ticket cancelled\" note (no refund wording for a free ticket)", () => {
    expect(items[CANCEL_ITEM.note].Put!.Item).toMatchObject({ PK: "USER#u1", kind: "ticket_cancelled", body: "You cancelled your ticket for Gala.", eventId: "e1" });
    const bare = cancelFreeItems({ eventId: "e1", userId: "u1", tierId: "t1", now: NOW });
    expect(bare[CANCEL_ITEM.note].Put!.Item!.body).toBe("You cancelled your ticket for the event.");
  });

  it("uses no bare reserved word and every alias is used", () => {
    for (const item of items.filter((i) => i.Update ?? i.ConditionCheck)) {
      const body = (item.Update ?? item.ConditionCheck) as { UpdateExpression?: string; ConditionExpression: string; ExpressionAttributeNames: Record<string, string> };
      const text = `${body.UpdateExpression ?? ""} ${body.ConditionExpression}`;
      expect(unaliasedReserved(body.UpdateExpression ?? "")).toEqual([]);
      expect(unaliasedReserved(body.ConditionExpression)).toEqual([]);
      for (const alias of Object.keys(body.ExpressionAttributeNames)) expect(text, alias).toContain(alias);
    }
  });
});
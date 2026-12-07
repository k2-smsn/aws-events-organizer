import { describe, expect, it } from "vitest";
import { unaliasedReserved } from "../../helpers/reserved-words";
import {
  emptyCounts, jobDoneUpdate, parseRecallJob, planRecallTicket, RECALL_CANCEL_ITEM, recallCancelItems, refundPendingUpdate, ticketsQuery,
} from "../../../src/lib/events/recall-rules";
import { recallJobKey } from "../../../src/lib/core/keys";

const NOW = "2030-01-01T00:00:00.000Z";

describe("recallJobKey", () => {
  it("one job item per event, in its own partition", () => {
    expect(recallJobKey("e1")).toEqual({ PK: "RECALL#e1", SK: "JOB" });
  });
});

describe("parseRecallJob", () => {
  const insert = { eventName: "INSERT", dynamodb: { SequenceNumber: "1", Keys: { PK: { S: "RECALL#e1" }, SK: { S: "JOB" } } } };

  it("the insertion of a job item gives the event id", () => {
    expect(parseRecallJob(insert)).toEqual({ eventId: "e1" });
  });
  it("anything else is ignored: other event names, other partitions, other sort keys, missing keys", () => {
    expect(parseRecallJob({ ...insert, eventName: "MODIFY" })).toBeNull();
    expect(parseRecallJob({ ...insert, eventName: "REMOVE" })).toBeNull();
    expect(parseRecallJob({ ...insert, dynamodb: { Keys: { PK: { S: "EVENT#e1" }, SK: { S: "JOB" } } } })).toBeNull();
    expect(parseRecallJob({ ...insert, dynamodb: { Keys: { PK: { S: "RECALL#e1" }, SK: { S: "META" } } } })).toBeNull();
    expect(parseRecallJob({ ...insert, dynamodb: { Keys: { PK: { S: "RECALL#" }, SK: { S: "JOB" } } } })).toBeNull();
    expect(parseRecallJob({ eventName: "INSERT" })).toBeNull();
  });
});

describe("planRecallTicket", () => {
  it("holds are released, free confirmed tickets cancelled, paid confirmed tickets marked for refund", () => {
    expect(planRecallTicket({ status: "held", pricePaidCents: 10000 })).toBe("release");
    expect(planRecallTicket({ status: "confirmed", pricePaidCents: 0 })).toBe("cancel");
    expect(planRecallTicket({ status: "confirmed", pricePaidCents: 10000 })).toBe("refund");
  });
  it("tickets that are already dealt with are skipped", () => {
    for (const status of ["cancelled", "refunded", "refund_pending", "weird"]) expect(planRecallTicket({ status, pricePaidCents: 0 }), status).toBe("skip");
  });
});

describe("ticketsQuery", () => {
  it("reads all tickets of one event consistently, with every name aliased and used", () => {
    const q = ticketsQuery("e1");
    expect(q.ConsistentRead).toBe(true);
    expect(q.ExpressionAttributeValues).toEqual({ ":pk": "EVENT#e1", ":prefix": "TICKET#" });
    expect(q.ExclusiveStartKey).toBeUndefined();
    const text = `${q.KeyConditionExpression} ${q.ProjectionExpression}`;
    expect(unaliasedReserved(q.KeyConditionExpression!)).toEqual([]);
    expect(unaliasedReserved(q.ProjectionExpression!)).toEqual([]);
    for (const alias of Object.keys(q.ExpressionAttributeNames!)) expect(text, alias).toContain(alias);
  });
  it("passes the page cursor on", () => {
    expect(ticketsQuery("e1", { a: 1 }).ExclusiveStartKey).toEqual({ a: 1 });
  });
});

describe("recallCancelItems", () => {
  const items = recallCancelItems({ eventId: "e1", userId: "u1", tierId: "t1", eventTitle: "Gala", now: NOW });

  it("ticket: confirmed AND free becomes cancelled with the reason recalled", () => {
    const u = items[RECALL_CANCEL_ITEM.ticket].Update!;
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(u.UpdateExpression).toBe("SET #status = :cancelled, #cancelledAt = :now, #cancelReason = :reason");
    expect(u.ConditionExpression).toBe("#status = :confirmed AND #price = :zero");
    expect(u.ExpressionAttributeValues).toMatchObject({ ":cancelled": "cancelled", ":reason": "recalled", ":zero": 0 });
  });
  it("tier: gives back taken and sold, never below zero, and there is no event check", () => {
    expect(items).toHaveLength(3);
    const u = items[RECALL_CANCEL_ITEM.tier].Update!;
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TIER#t1" });
    expect(u.UpdateExpression).toBe("SET #taken = #taken - :one, #sold = #sold - :one");
    expect(u.ConditionExpression).toBe("#taken >= :one AND #sold >= :one");
  });
  it("note: \"event recalled, ticket cancelled\" in the student's partition", () => {
    expect(items[RECALL_CANCEL_ITEM.note].Put!.Item).toMatchObject({ PK: "USER#u1", kind: "event_recalled", body: "Gala was recalled by its organizers. Your ticket is cancelled.", eventId: "e1" });
  });
  it("uses no bare reserved word and every alias is used", () => {
    for (const item of items.filter((i) => i.Update)) {
      const u = item.Update!;
      const text = `${u.UpdateExpression} ${u.ConditionExpression}`;
      expect(unaliasedReserved(u.UpdateExpression!)).toEqual([]);
      expect(unaliasedReserved(u.ConditionExpression!)).toEqual([]);
      for (const alias of Object.keys(u.ExpressionAttributeNames!)) expect(text, alias).toContain(alias);
    }
  });
});

describe("refundPendingUpdate", () => {
  const u = refundPendingUpdate({ eventId: "e1", userId: "u1", now: NOW });
  it("only a confirmed PAID ticket becomes refund_pending; counters are not touched", () => {
    expect(u.Key).toEqual({ PK: "EVENT#e1", SK: "TICKET#u1" });
    expect(u.UpdateExpression).toBe("SET #status = :pending, #refundPendingAt = :now");
    expect(u.ConditionExpression).toBe("#status = :confirmed AND #price > :zero");
    expect(u.ExpressionAttributeValues).toMatchObject({ ":pending": "refund_pending" });
  });
  it("uses no bare reserved word and every alias is used", () => {
    const text = `${u.UpdateExpression} ${u.ConditionExpression}`;
    expect(unaliasedReserved(u.UpdateExpression!)).toEqual([]);
    expect(unaliasedReserved(u.ConditionExpression!)).toEqual([]);
    for (const alias of Object.keys(u.ExpressionAttributeNames!)) expect(text, alias).toContain(alias);
  });
});

describe("jobDoneUpdate", () => {
  it("stores the counts and marks the job done (done_with_errors when something failed)", () => {
    const ok = jobDoneUpdate({ eventId: "e1", counts: { ...emptyCounts(), cancelled: 2 }, now: NOW });
    expect(ok.Key).toEqual({ PK: "RECALL#e1", SK: "JOB" });
    expect(ok.ExpressionAttributeValues).toMatchObject({ ":status": "done", ":now": NOW, ":counts": { cancelled: 2, failed: 0 } });
    const bad = jobDoneUpdate({ eventId: "e1", counts: { ...emptyCounts(), failed: 1 }, now: NOW });
    expect(bad.ExpressionAttributeValues).toMatchObject({ ":status": "done_with_errors" });
  });
  it("only edits an EXISTING job item: creating one would be a stream INSERT that starts the processor again", () => {
    const u = jobDoneUpdate({ eventId: "e1", counts: emptyCounts(), now: NOW });
    expect(u.ConditionExpression).toBe("attribute_exists(PK)");
    expect(u.UpdateExpression).not.toContain("ttl");
  });
  it("uses no bare reserved word and every alias and value is used", () => {
    const u = jobDoneUpdate({ eventId: "e1", counts: emptyCounts(), now: NOW });
    expect(unaliasedReserved(u.UpdateExpression!)).toEqual([]);
    expect(unaliasedReserved(u.ConditionExpression!)).toEqual([]);
    for (const alias of Object.keys(u.ExpressionAttributeNames!)) expect(u.UpdateExpression, alias).toContain(alias);
    for (const placeholder of Object.keys(u.ExpressionAttributeValues!)) expect(u.UpdateExpression, placeholder).toContain(placeholder);
  });
});
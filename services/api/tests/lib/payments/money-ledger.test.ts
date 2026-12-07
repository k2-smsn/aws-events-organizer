import { describe, expect, it } from "vitest";
import { moneyItems, moneyLinesQuery, toMoneyLine, toTotals } from "../../../src/lib/payments/money-ledger";

// The org's money ledger. A line and a change of the totals per payment moving, and the shapes of the read side.
const NOW = "2030-01-01T00:10:00.000Z";
const ticket = { paymentId: "p1", orgId: "o1", userId: "u1", eventId: "e1", amountCents: 15000 };
const fee = { paymentId: "p2", orgId: "o1", userId: "u1", purpose: "membership", amountCents: 25000 };

describe("moneyItems", () => {
  it("money in for a ticket: the line (with names) and +amount on inCents", () => {
    const [line, totals] = moneyItems(ticket, { flow: "in", now: NOW, names: { userName: "Dan Santos", eventTitle: "Open Lab" } });
    expect(line!.Put!.Item!).toMatchObject({
      PK: "ORGMONEY#o1",
      orgId: "o1",
      flow: "in",
      amountCents: 15000,
      purpose: "ticket",
      paymentId: "p1",
      userId: "u1",
      userName: "Dan Santos",
      eventId: "e1",
      eventTitle: "Open Lab",
      createdAt: NOW,
    });
    expect(line!.Put!.Item!.SK).toMatch(/^LINE#2030-01-01T00:10:00\.000Z-[0-9a-f]{8}$/);
    expect(line!.Put!.Item!.id).toBe((line!.Put!.Item!.SK as string).slice("LINE#".length));
    expect(line!.Put!.Item!).not.toHaveProperty("reason");
    expect(line!.Put!.Item!).not.toHaveProperty("status"); // never seen by the stream readers
    expect(totals!.Update).toMatchObject({
      Key: { PK: "ORGMONEY#o1", SK: "TOTALS" },
      ExpressionAttributeNames: { "#sum": "inCents" },
      ExpressionAttributeValues: { ":amount": 15000, ":now": NOW },
    });
  });

  it("money out with its cause adds to outCents; a reversed refund takes it back off", () => {
    const [out, outTotals] = moneyItems(ticket, { flow: "out", now: NOW, reason: "student_cancel" });
    expect(out!.Put!.Item!).toMatchObject({ flow: "out", reason: "student_cancel" });
    expect(outTotals!.Update!.ExpressionAttributeNames).toMatchObject({ "#sum": "outCents" });
    expect(outTotals!.Update!.ExpressionAttributeValues).toMatchObject({ ":amount": 15000 });
    const [, back] = moneyItems(ticket, { flow: "reversed", now: NOW, reason: "student_cancel" });
    expect(back!.Update!.ExpressionAttributeNames).toMatchObject({ "#sum": "outCents" });
    expect(back!.Update!.ExpressionAttributeValues).toMatchObject({ ":amount": -15000 });
  });

  it("a membership fee is a membership line with no event, even if a title was given", () => {
    const [line] = moneyItems({ ...fee, eventId: "e9" }, { flow: "in", now: NOW, names: { userName: "Dan Santos", eventTitle: "x" } });
    expect(line!.Put!.Item!).toMatchObject({ purpose: "membership", amountCents: 25000, userName: "Dan Santos" });
    expect(line!.Put!.Item!).not.toHaveProperty("eventId");
    expect(line!.Put!.Item!).not.toHaveProperty("eventTitle");
  });

  it("names that could not be read are left out, never undefined", () => {
    const [line] = moneyItems(ticket, { flow: "in", now: NOW, names: {} });
    expect(Object.values(line!.Put!.Item!)).not.toContain(undefined);
    expect(line!.Put!.Item!).not.toHaveProperty("userName");
    expect(line!.Put!.Item!).not.toHaveProperty("eventTitle");
  });

  it("no org or no positive amount: no ledger items (the money still moves)", () => {
    expect(moneyItems({ ...ticket, orgId: undefined }, { flow: "in", now: NOW })).toEqual([]);
    expect(moneyItems({ ...ticket, orgId: "" }, { flow: "in", now: NOW })).toEqual([]);
    expect(moneyItems({ ...ticket, amountCents: 0 }, { flow: "in", now: NOW })).toEqual([]);
    expect(moneyItems({ ...ticket, amountCents: "150" }, { flow: "in", now: NOW })).toEqual([]);
  });

  it("two lines written in the same millisecond get different ids", () => {
    const a = moneyItems(ticket, { flow: "in", now: NOW })[0]!.Put!.Item!.SK;
    const b = moneyItems(ticket, { flow: "in", now: NOW })[0]!.Put!.Item!.SK;
    expect(a).not.toBe(b);
  });
});

describe("the read side", () => {
  it("the lines query reads only LINE# items of the org, newest first, consistently", () => {
    expect(moneyLinesQuery({ orgId: "o1", limit: 20 })).toMatchObject({
      KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :line)",
      ExpressionAttributeValues: { ":pk": "ORGMONEY#o1", ":line": "LINE#" },
      ScanIndexForward: false,
      ConsistentRead: true,
      Limit: 20,
    });
    expect(moneyLinesQuery({ orgId: "o1", limit: 5, startKey: { PK: "a", SK: "b" } }).ExclusiveStartKey).toEqual({ PK: "a", SK: "b" });
  });

  it("totals: zero before the first payment, and net = in - out", () => {
    expect(toTotals(undefined)).toEqual({ inCents: 0, outCents: 0, netCents: 0 });
    expect(toTotals({ inCents: 40000 })).toEqual({ inCents: 40000, outCents: 0, netCents: 40000 });
    expect(toTotals({ inCents: 40000, outCents: 15000 })).toEqual({ inCents: 40000, outCents: 15000, netCents: 25000 });
  });

  it("a line as the API returns it: no payment or user id, missing names as null", () => {
    const [line] = moneyItems(ticket, { flow: "out", now: NOW, reason: "event_recalled", names: { userName: "Dan Santos" } });
    const row = toMoneyLine(line!.Put!.Item!);
    expect(row).toEqual({
      id: line!.Put!.Item!.id,
      at: NOW,
      flow: "out",
      amountCents: 15000,
      purpose: "ticket",
      userName: "Dan Santos",
      eventId: "e1",
      eventTitle: null,
      reason: "event_recalled",
    });
  });
});

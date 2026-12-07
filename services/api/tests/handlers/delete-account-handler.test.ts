import { beforeEach, describe, expect, it, vi } from "vitest";

// Deleting an account, delete-account with DELETE /me and the admin's DELETE /users/{email}, and the guard that keeps a
// deleted account's old token from claiming or applying, called as API Gateway would call them. DynamoDB is a small fake
// table, and Cognito and the best effort name readers are replaced. The real rules and item builders run.
const send = vi.hoisted(() => vi.fn());
const cognitoSend = vi.hoisted(() => vi.fn());
const readOrgName = vi.hoisted(() => vi.fn());
const readUserName = vi.hoisted(() => vi.fn());
const syncSoldOut = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("@aws-sdk/client-cognito-identity-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-cognito-identity-provider")>()),
  CognitoIdentityProviderClient: class {
    send = cognitoSend;
  },
}));
vi.mock("../../src/lib/orgs/org-name", () => ({ readOrgName }));
vi.mock("../../src/lib/account/user-name", () => ({ readUserName }));
vi.mock("../../src/lib/events/sold-out", () => ({ syncSoldOut }));
import { handler as deleteAccount } from "../../src/handlers/delete-account";
import { handler as claimTicket } from "../../src/handlers/claim-ticket";
import { handler as applyToOrg } from "../../src/handlers/apply-to-org";
import { DIRECTOR_ROLE_ID } from "../../src/lib/orgs/permissions";

type Item = Record<string, unknown>;
type Res = { statusCode: number; body: string };
type Cmd = { constructor: { name: string }; input: Item };
const ME = "DELETE /me";
const ADMIN = "DELETE /users/{email}";
const FUTURE = "2099-01-10T10:00:00.000Z";
const PAST = "2020-01-10T10:00:00.000Z";

const call = (h: (e: never) => Promise<unknown>, p: { routeKey?: string; sub?: string; groups?: string; params?: Record<string, string>; body?: unknown }) =>
  h({
    routeKey: p.routeKey,
    pathParameters: p.params ?? {},
    body: p.body === undefined ? undefined : JSON.stringify(p.body),
    requestContext: { authorizer: { jwt: { claims: { sub: p.sub ?? "ana", username: `${p.sub ?? "ana"}-username`, ...(p.groups && { "cognito:groups": p.groups }) } } } },
  } as never) as Promise<Res>;
const bodyOf = (res: Res) => JSON.parse(res.body);
const ccf = () => Object.assign(new Error("ccf"), { name: "ConditionalCheckFailedException" });
const canceled = (codes: string[]) => Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });
const notFound = () => Object.assign(new Error("nf"), { name: "UserNotFoundException" });

// The fake table: items by "PK|SK". GSI queries match on the GSI keys. Writes are applied simply (Put, Delete; Updates are only
// recorded) and logged in order. `fail` makes the next write of a command name throw.
let table: Map<string, Item>;
let log: { cmd: string; input: Item }[];
let fail: Record<string, Error[]>;
const k = (key: { PK: unknown; SK: unknown }) => `${key.PK}|${key.SK}`;
const put = (item: Item) => table.set(k(item as { PK: string; SK: string }), item);
const cmds = () => log.map((l) => l.cmd);
const writes = () => log.filter((l) => !["GetCommand", "QueryCommand", "AdminGetUserCommand", "AdminListGroupsForUserCommand"].includes(l.cmd));

beforeEach(() => {
  table = new Map();
  log = [];
  fail = {};
  readOrgName.mockReset().mockResolvedValue("Chess Club");
  readUserName.mockReset().mockResolvedValue("Ada Admin");
  syncSoldOut.mockReset().mockResolvedValue(undefined);
  cognitoSend.mockReset().mockImplementation(async (cmd: Cmd) => {
    log.push({ cmd: cmd.constructor.name, input: cmd.input });
    return {};
  });
  send.mockReset().mockImplementation(async (cmd: Cmd) => {
    const name = cmd.constructor.name;
    const input = cmd.input;
    log.push({ cmd: name, input });
    const failure = fail[name]?.shift();
    if (failure) throw failure;
    if (name === "GetCommand") return { Item: table.get(k(input.Key as { PK: string; SK: string })) };
    if (name === "QueryCommand") {
      const pk = (input.ExpressionAttributeValues as Item)[":pk"];
      const field = input.IndexName === "GSI1" ? "GSI1PK" : input.IndexName === "GSI3" ? "GSI3PK" : "PK";
      return { Items: [...table.values()].filter((i) => i[field] === pk) };
    }
    if (name === "PutCommand") {
      const item = input.Item as Item;
      if (String(input.ConditionExpression).includes("deletedAt") && table.get(k(item as { PK: string; SK: string }))?.deletedAt) throw ccf();
      put(item);
      return {};
    }
    if (name === "DeleteCommand") {
      table.delete(k(input.Key as { PK: string; SK: string }));
      return {};
    }
    if (name === "TransactWriteCommand") {
      for (const t of input.TransactItems as Item[]) {
        if (t.Put) put((t.Put as Item).Item as Item);
        if (t.Delete) table.delete(k((t.Delete as Item).Key as { PK: string; SK: string }));
      }
      return {};
    }
    if (name === "BatchWriteCommand") {
      for (const r of Object.values(input.RequestItems as Record<string, Item[]>)[0]) table.delete(k((r.DeleteRequest as Item).Key as { PK: string; SK: string }));
      return {};
    }
    throw new Error(`unexpected ${name}`);
  });
});

// Ana's world.
const profile = () => put({ PK: "USER#ana", SK: "PROFILE", userId: "ana", name: "Ana Reyes", email: "ana@example.com" });
const ev = (id: string, over: Item = {}) => put({ PK: `EVENT#${id}`, SK: "META", eventId: id, title: `Event ${id}`, status: "published", startsAt: FUTURE, ...over });
const tix = (eventId: string, over: Item = {}) =>
  put({ PK: `EVENT#${eventId}`, SK: "TICKET#ana", GSI1PK: "USER#ana", GSI1SK: `TICKET#${FUTURE}`, eventId, userId: "ana", tierId: "t1", status: "confirmed", pricePaidCents: 0, ...over });
const member = (orgId: string, over: Item = {}) =>
  put({ PK: `ORG#${orgId}`, SK: "MEMBER#ana", GSI1PK: "USER#ana", GSI1SK: `MEMBER#${orgId}`, orgId, userId: "ana", name: "Ana Reyes", status: "approved", ...over });
const payment = (id: string, over: Item = {}) =>
  put({ PK: `PAYMENT#${id}`, SK: "META", paymentId: id, userId: "ana", amountCents: 15000, status: "paid", GSI3PK: "MYPAY#ana", GSI3SK: `${PAST}#${id}`, ...over });

describe("DELETE /me: the student deletes their own account", () => {
  it("releases the hold, cancels the free ticket, deletes the other tickets, memberships (logged) and the partition, then the Cognito user", async () => {
    profile();
    ev("e1");
    tix("e1", { status: "held", pricePaidCents: 15000, holdExpiresAt: FUTURE });
    ev("e2", { soldOut: true });
    tix("e2");
    ev("e3");
    tix("e3", { pricePaidCents: 15000, paymentId: "p3" }); // paid, no refund policy: the spot stays sold
    ev("e4", { startsAt: PAST });
    tix("e4", { checkedInAt: PAST });
    member("o1", { roleId: "r1", lastPaymentId: "p9" });
    payment("p9", { purpose: "membership", refundableUntil: PAST });
    member("o2", { status: "pending" });
    put({ PK: "USER#ana", SK: "NOTIF#1" });
    put({ PK: "USER#ana", SK: "NOTIF#2" });
    put({ PK: "USER#ana", SK: "PAYLIMIT#EVENT#e3#2030-01-01" });

    const res = await call(deleteAccount, { routeKey: ME });
    expect(res.statusCode).toBe(200);
    expect(bodyOf(res)).toEqual({ userId: "ana", deleted: true, ticketsReleased: 1, ticketsCancelled: 1, ticketsDeleted: 2, membershipsDeleted: 2, itemsDeleted: 4 });
    // Four items: two notes, the counter, and the ticket cancelled note the free cancel wrote a moment before.

    // The tombstone is the FIRST write; the Cognito user is the LAST call.
    expect(writes()[0]).toMatchObject({ cmd: "PutCommand" });
    expect(table.get("USER#ana|PROFILE")).toMatchObject({ userId: "ana", name: "Deleted user", deletedBy: "ana" });
    expect(table.get("USER#ana|PROFILE")).not.toHaveProperty("email");
    expect(log.at(-1)).toEqual({ cmd: "AdminDeleteUserCommand", input: { UserPoolId: undefined, Username: "ana-username" } });

    // Tickets and memberships are gone; the payment is kept; only the tombstone is left in Ana's partition.
    expect([...table.keys()].filter((key) => key.includes("TICKET#") || key.includes("MEMBER#"))).toEqual([]);
    expect(table.has("PAYMENT#p9|META")).toBe(true);
    expect([...table.keys()].filter((key) => key.startsWith("USER#ana|"))).toEqual(["USER#ana|PROFILE"]);
    expect(syncSoldOut).toHaveBeenCalledWith("e2");

    // One log entry per membership, by Ana herself.
    const logs = [...table.values()].filter((i) => String(i.PK).startsWith("ORGLOG#"));
    expect(logs.map((l) => [l.PK, l.action, l.actorId, l.actorName, l.targetName])).toEqual([
      ["ORGLOG#o1", "member.account_deleted", "ana", "Ana Reyes", "Ana Reyes"],
      ["ORGLOG#o2", "member.account_deleted", "ana", "Ana Reyes", "Ana Reyes"],
    ]);
    expect(logs[0].details).toEqual({ memberStatus: "approved", roleId: "r1" });
  });

  it("refuses an admin account, without reading or writing anything", async () => {
    const res = await call(deleteAccount, { routeKey: ME, groups: "[admin]" });
    expect(res.statusCode).toBe(409);
    expect(bodyOf(res).error).toBe("An admin account cannot be deleted");
    expect(log).toEqual([]);
  });

  it("refuses with every reason while money can move or the user is a Director; nothing is written", async () => {
    profile();
    ev("e1", { title: "Gala Night" });
    tix("e1", { pricePaidCents: 15000, paymentId: "p1", refundableUntil: FUTURE });
    member("o1", { roleId: DIRECTOR_ROLE_ID });
    payment("p2", { status: "refunding", amountCents: 5000 });

    const res = await call(deleteAccount, { routeKey: ME });
    expect(res.statusCode).toBe(409);
    expect(bodyOf(res).reasons).toEqual([
      "The ticket to Gala Night can still be cancelled for a refund of PHP 150.00. Cancel it first, or wait until its refund window ends.",
      "The account is the Director of Chess Club. The admin must set another Director first.",
      "A refund of PHP 50.00 is still on its way. Try again once it has arrived.",
    ]);
    expect(bodyOf(res).error).toBe(bodyOf(res).reasons[0]);
    expect(writes()).toEqual([]);
  });

  it("a demo account refuses (first reason), with its other reasons; nothing is written", async () => {
    put({ PK: "USER#ana", SK: "PROFILE", userId: "ana", name: "Dan Lim", email: "student@example.com" });
    payment("p2", { status: "refunding", amountCents: 5000 });
    const res = await call(deleteAccount, { routeKey: ME });
    expect(res.statusCode).toBe(409);
    expect(bodyOf(res).reasons).toEqual(["This is a shared demo account, so it cannot be deleted.", "A refund of PHP 50.00 is still on its way. Try again once it has arrived."]);
    expect(writes()).toEqual([]);
    expect(cmds()).not.toContain("AdminDeleteUserCommand");
  });

  it("a fee that can still be refunded refuses too", async () => {
    profile();
    member("o1", { lastPaymentId: "p9" });
    payment("p9", { purpose: "membership", amountCents: 10000, refundableUntil: FUTURE });
    const res = await call(deleteAccount, { routeKey: ME });
    expect(res.statusCode).toBe(409);
    expect(bodyOf(res).error).toBe("The membership fee of PHP 100.00 for Chess Club can still be refunded. Refund it first, or wait until its refund window ends.");
  });

  it("a retry after a deletion that stopped halfway finishes it (tombstone and Cognito user already gone)", async () => {
    put({ PK: "USER#ana", SK: "PROFILE", userId: "ana", name: "Deleted user", deletedAt: PAST, deletedBy: "ana" });
    member("o1");
    cognitoSend.mockRejectedValueOnce(notFound());
    const res = await call(deleteAccount, { routeKey: ME });
    expect(res.statusCode).toBe(200);
    expect(table.get("USER#ana|PROFILE")).toMatchObject({ deletedAt: PAST }); // the first deletion time is kept
    // The log entry has no name: the tombstone's "Deleted user" is not the actor's name.
    const entry = [...table.values()].find((i) => String(i.PK).startsWith("ORGLOG#"))!;
    expect(entry.actorId).toBe("ana");
    expect(entry).not.toHaveProperty("actorName");
  });

  it("something that changed between the read and the write answers 409, and the Cognito user stays", async () => {
    profile();
    ev("e4", { startsAt: PAST });
    tix("e4");
    fail.DeleteCommand = [ccf()];
    let res = await call(deleteAccount, { routeKey: ME });
    expect(res.statusCode).toBe(409);
    expect(bodyOf(res).error).toBe("Something changed while deleting the account. Please try again.");
    expect(cmds()).not.toContain("AdminDeleteUserCommand");

    // A hold that was paid (or released) meanwhile: the release finds it gone.
    log = [];
    table.clear();
    profile();
    ev("e1");
    tix("e1", { status: "held", pricePaidCents: 15000, holdExpiresAt: FUTURE });
    fail.TransactWriteCommand = [canceled(["ConditionalCheckFailed", "None"])];
    res = await call(deleteAccount, { routeKey: ME });
    expect(res.statusCode).toBe(409);
    expect(cmds()).not.toContain("AdminDeleteUserCommand");
  });
});

describe("DELETE /users/{email}: the admin deletes an account", () => {
  const asAdmin = (email: string) => call(deleteAccount, { routeKey: ADMIN, sub: "admin1", groups: "[admin]", params: { email } });

  it("only the admin group; a bad email 400; an unknown email 404; an admin account 409", async () => {
    expect((await call(deleteAccount, { routeKey: ADMIN, params: { email: "ana@example.com" } })).statusCode).toBe(403);
    expect((await asAdmin("not-an-email")).statusCode).toBe(400);
    expect(log).toEqual([]);

    cognitoSend.mockRejectedValueOnce(notFound());
    expect((await asAdmin("nobody@example.com")).statusCode).toBe(404);

    cognitoSend.mockImplementation(async (cmd: Cmd) => {
      log.push({ cmd: cmd.constructor.name, input: cmd.input });
      if (cmd.constructor.name === "AdminGetUserCommand") return { Username: "boss-username", UserAttributes: [{ Name: "sub", Value: "boss" }] };
      return { Groups: [{ GroupName: "admin" }] };
    });
    const res = await asAdmin("boss@example.com");
    expect(res.statusCode).toBe(409);
    expect(bodyOf(res).error).toBe("An admin account cannot be deleted");
    expect(writes()).toEqual([]);
  });

  it("finds the user by the lowercase email and deletes them; the log names the admin", async () => {
    profile();
    member("o1");
    cognitoSend.mockImplementation(async (cmd: Cmd) => {
      log.push({ cmd: cmd.constructor.name, input: cmd.input });
      if (cmd.constructor.name === "AdminGetUserCommand") return { Username: "ana-username", UserAttributes: [{ Name: "sub", Value: "ana" }] };
      if (cmd.constructor.name === "AdminListGroupsForUserCommand") return { Groups: [{ GroupName: "student" }] };
      return {};
    });
    const res = await asAdmin("Ana%40Example.com");
    expect(res.statusCode).toBe(200);
    expect(log[0].input).toMatchObject({ Username: "ana@example.com" });
    expect(log.at(-1)).toMatchObject({ cmd: "AdminDeleteUserCommand", input: { Username: "ana-username" } });
    expect(table.get("USER#ana|PROFILE")).toMatchObject({ deletedBy: "admin1" });
    const entry = [...table.values()].find((i) => String(i.PK).startsWith("ORGLOG#"))!;
    expect(entry).toMatchObject({ actorId: "admin1", actorName: "Ada Admin", userId: "ana", targetName: "Ana Reyes" });
  });

  it("a demo account found by its email refuses, even if its profile is missing", async () => {
    cognitoSend.mockImplementation(async (cmd: Cmd) => {
      log.push({ cmd: cmd.constructor.name, input: cmd.input });
      if (cmd.constructor.name === "AdminGetUserCommand") return { Username: "ella-username", UserAttributes: [{ Name: "sub", Value: "ana" }] };
      return { Groups: [{ GroupName: "student" }] };
    });
    const res = await asAdmin("Student2@example.com");
    expect(res.statusCode).toBe(409);
    expect(bodyOf(res).reasons).toEqual(["This is a shared demo account, so it cannot be deleted."]);
    expect(writes()).toEqual([]);
    expect(cmds()).not.toContain("AdminDeleteUserCommand");
  });

  it("any other route is 404", async () => {
    expect((await call(deleteAccount, { routeKey: "GET /me" })).statusCode).toBe(404);
  });
});

describe("the guard: a deleted account's old token", () => {
  it("claim-ticket: the profile check (the LAST item) fails -> 403, tried once", async () => {
    ev("e1", { orgId: "o1", visibility: "public" });
    put({ PK: "EVENT#e1", SK: "TIER#t1", tierId: "t1", nonMemberPriceCents: 0 });
    fail.TransactWriteCommand = [canceled(["None", "None", "None", "None", "ConditionalCheckFailed"])];
    const res = await call(claimTicket, { params: { eventId: "e1" }, body: { tierId: "t1" } });
    expect(res.statusCode).toBe(403);
    expect(bodyOf(res).error).toBe("This account was deleted");
    const tx = log.filter((l) => l.cmd === "TransactWriteCommand");
    expect(tx).toHaveLength(1);
    const items = tx[0].input.TransactItems as Item[];
    expect(items.at(-1)).toMatchObject({ ConditionCheck: { Key: { PK: "USER#ana", SK: "PROFILE" } } });
  });

  it("apply-to-org: a tombstone profile -> 403, nothing written", async () => {
    put({ PK: "ORG#o1", SK: "META", orgId: "o1", status: "active" });
    put({ PK: "USER#ana", SK: "PROFILE", userId: "ana", name: "Deleted user", deletedAt: PAST });
    const res = await call(applyToOrg, { params: { orgId: "o1" } });
    expect(res.statusCode).toBe(403);
    expect(bodyOf(res).error).toBe("This account was deleted");
    expect(writes()).toEqual([]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";

// Every officer, Director and admin action writes one activity log entry INSIDE its own transaction. Each logging handler is
// called as API Gateway would call it. DynamoDB, the permission check, Cognito, S3 deletes and the best effort name read are
// replaced. The real rules and item builders run.
const send = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
const readUserName = vi.hoisted(() => vi.fn());
const cognitoSend = vi.hoisted(() => vi.fn());
const deleteQuietly = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../src/lib/orgs/org-access", () => ({ requireOrgAccess }));
vi.mock("../../src/lib/account/user-name", () => ({ readUserName }));
vi.mock("../../src/lib/core/s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/s3")>()),
  deleteQuietly,
}));
vi.mock("@aws-sdk/client-cognito-identity-provider", () => ({
  CognitoIdentityProviderClient: class {
    send = cognitoSend;
  },
  AdminGetUserCommand: class {
    constructor(public input: unknown) {}
  },
}));
import { handler as addTier } from "../../src/handlers/add-tier";
import { handler as createEvent } from "../../src/handlers/create-event";
import { handler as createOrg } from "../../src/handlers/create-org";
import { handler as createRole } from "../../src/handlers/create-role";
import { handler as deleteEvent } from "../../src/handlers/delete-event";
import { handler as deleteRole } from "../../src/handlers/delete-role";
import { handler as deleteTier } from "../../src/handlers/delete-tier";
import { handler as listOrgLogs } from "../../src/handlers/list-org-logs";
import { handler as recallEvent } from "../../src/handlers/recall-event";
import { handler as removeMemberRole } from "../../src/handlers/remove-member-role";
import { handler as replaceTier } from "../../src/handlers/replace-tier";
import { handler as setDirector } from "../../src/handlers/set-director";
import { handler as setEventStatus } from "../../src/handlers/set-event-status";
import { handler as setMemberRole } from "../../src/handlers/set-member-role";
import { handler as setVisibility } from "../../src/handlers/set-visibility";
import { handler as updateEvent } from "../../src/handlers/update-event";
import { handler as updateOrg } from "../../src/handlers/update-org";
import { handler as updateRole } from "../../src/handlers/update-role";

type Res = { statusCode: number; body: string };
type Handler = (event: never) => Promise<unknown>;
const call = (h: Handler, params: Record<string, string>, body?: unknown, opts: { groups?: string; qs?: Record<string, string> } = {}) =>
  h({
    pathParameters: params,
    body: body === undefined ? undefined : JSON.stringify(body),
    queryStringParameters: opts.qs,
    requestContext: { authorizer: { jwt: { claims: { sub: "ben", ...(opts.groups && { "cognito:groups": opts.groups }) } } } },
  } as never) as Promise<Res>;

type Item = Record<string, unknown>;
type Cmd = { constructor: { name: string }; input: Item };
const writeOf = () => {
  const write = send.mock.calls.map((c) => c[0] as Cmd).find((c) => c.constructor.name === "TransactWriteCommand");
  return write!.input.TransactItems as { Put?: { Item: Item } }[];
};
// The one log entry of the action's transaction (and it is always the only one).
const logOf = () => {
  const entries = writeOf().filter((i) => String(i.Put?.Item.PK ?? "").startsWith("ORGLOG#"));
  expect(entries).toHaveLength(1);
  return entries[0]!.Put!.Item;
};
const canceled = (codes: string[]) => Object.assign(new Error("canceled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code) => ({ Code })) });

const FUTURE = "2031-01-10T10:00:00.000Z";
const FUTURE_END = "2031-01-10T14:00:00.000Z";
const draftEvent = (over: Item = {}) => ({
  Item: {
    eventId: "e1",
    orgId: "o1",
    title: "Gala",
    status: "draft",
    visibility: "public",
    startsAt: FUTURE,
    endsAt: FUTURE_END,
    updatedAt: "2030-01-01T00:00:00.000Z",
    tierSummary: [{ tierId: "t1", name: "General", nonMemberPriceCents: 15000 }],
    ...over,
  },
});

beforeEach(() => {
  send.mockReset();
  cognitoSend.mockReset();
  deleteQuietly.mockReset();
  readUserName.mockReset().mockResolvedValue("Admin One");
  requireOrgAccess.mockReset().mockResolvedValue({ ok: true, access: { name: "Ben Cruz" } });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("members and roles", () => {
  it("set-member-role: who gave whom which role, and the role they held before", async () => {
    send
      .mockResolvedValueOnce({ Item: { status: "approved", name: "Ana Reyes", roleId: "r0" } })
      .mockResolvedValueOnce({ Item: { title: "Treasurer" } })
      .mockResolvedValueOnce({});
    expect((await call(setMemberRole, { orgId: "o1", userId: "ana" }, { roleId: "r1" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({
      PK: "ORGLOG#o1",
      action: "member.role_set",
      actorId: "ben",
      actorName: "Ben Cruz",
      userId: "ana",
      targetName: "Ana Reyes",
      changes: [{ field: "roleId", from: "r0", to: "r1" }],
      details: { roleTitle: "Treasurer" },
    });
  });
  it("set-member-role: a member that changed in between is a 409, so no entry exists without the change", async () => {
    send
      .mockResolvedValueOnce({ Item: { status: "approved", name: "Ana Reyes" } })
      .mockResolvedValueOnce({ Item: { title: "Treasurer" } })
      .mockRejectedValueOnce(canceled(["ConditionalCheckFailed", "None"]));
    expect((await call(setMemberRole, { orgId: "o1", userId: "ana" }, { roleId: "r1" })).statusCode).toBe(409);
  });
  it("set-member-role: a role id longer than 64 characters is a 400 before anything is read", async () => {
    const res = await call(setMemberRole, { orgId: "o1", userId: "ana" }, { roleId: "r".repeat(65) });
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: "roleId: is too long" });
    expect(send).not.toHaveBeenCalled();
  });
  it("remove-member-role: the role that was taken away", async () => {
    send.mockResolvedValueOnce({ Item: { status: "approved", name: "Ana Reyes", roleId: "r1" } }).mockResolvedValueOnce({});
    expect((await call(removeMemberRole, { orgId: "o1", userId: "ana" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "member.role_removed", changes: [{ field: "roleId", from: "r1", to: null }] });
    expect(writeOf()[0]).toMatchObject({ Update: { UpdateExpression: "REMOVE roleId", ConditionExpression: "roleId = :current" } });
  });
  it("create-role: the title and permissions it was made with", async () => {
    send.mockResolvedValueOnce({});
    expect((await call(createRole, { orgId: "o1" }, { title: "Treasurer", permissions: ["members.review", "logs.view"] })).statusCode).toBe(201);
    const log = logOf();
    expect(log).toMatchObject({ action: "role.created", targetName: "Treasurer", details: { title: "Treasurer", permissions: "members.review, logs.view" } });
    expect(log.subject).toMatch(/^ROLE#/);
  });
  it("update-role: each changed field before and after; the error mapping still reads the role update first", async () => {
    send.mockResolvedValueOnce({ Item: { title: "Treasurer", permissions: ["members.review"] } }).mockResolvedValueOnce({});
    expect((await call(updateRole, { orgId: "o1", roleId: "r1" }, { permissions: ["members.review", "logs.view"] })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "role.updated", roleId: "r1", changes: [{ field: "permissions", from: "members.review", to: "members.review, logs.view" }] });

    send.mockReset().mockResolvedValueOnce({ Item: { title: "Treasurer", permissions: ["members.review"] } }).mockRejectedValueOnce(canceled(["ConditionalCheckFailed", "None"]));
    expect((await call(updateRole, { orgId: "o1", roleId: "r1" }, { title: "Cashier" })).statusCode).toBe(404);
  });
  it("delete-role: a record of the deleted role and its permissions", async () => {
    send.mockResolvedValueOnce({ Item: { title: "Treasurer", permissions: ["members.review"] } }).mockResolvedValueOnce({ Items: [] }).mockResolvedValueOnce({});
    expect((await call(deleteRole, { orgId: "o1", roleId: "r1" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "role.deleted", targetName: "Treasurer", details: { permissions: "members.review" } });
  });
});

describe("org and admin actions", () => {
  it("create-org: the admin who created it (name read best effort) and what with", async () => {
    send.mockResolvedValueOnce({});
    const res = await call(createOrg, {}, { name: "Photo Society", description: "Cameras" }, { groups: "[admin]" });
    expect(res.statusCode).toBe(201);
    const log = logOf();
    expect(log).toMatchObject({ action: "org.created", actorId: "ben", actorName: "Admin One", targetName: "Photo Society", subject: "ORG" });
    expect(log.PK).toBe(`ORGLOG#${JSON.parse(res.body).orgId}`);
    expect(log.details).toEqual({ name: "Photo Society", description: "Cameras", applicationsOpenAt: null, applicationsCloseAt: null });
  });
  it("create-org: without the admin's name the entry still names the admin's id", async () => {
    readUserName.mockResolvedValueOnce(undefined);
    send.mockResolvedValueOnce({});
    await call(createOrg, {}, { name: "Photo Society" }, { groups: "[admin]" });
    expect(logOf()).not.toHaveProperty("actorName");
    expect(logOf().actorId).toBe("ben");
  });
  it("set-director: which admin made whom the Director, replacing whom", async () => {
    send
      .mockResolvedValueOnce({ Item: { directorId: "old" } })
      .mockResolvedValueOnce({ Item: { name: "Dana Lim", email: "dana@example.com" } })
      .mockResolvedValueOnce({});
    cognitoSend.mockResolvedValueOnce({ UserAttributes: [{ Name: "sub", Value: "dana" }] });
    expect((await call(setDirector, { orgId: "o1" }, { email: "dana@example.com" }, { groups: "[admin]" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({
      action: "org.director_set",
      actorName: "Admin One",
      userId: "dana",
      targetName: "Dana Lim",
      changes: [{ field: "directorId", from: "old", to: "dana" }],
    });
  });
  it("update-org: the sent fields before and after; the org update stays the first item", async () => {
    send.mockResolvedValueOnce({ Item: { name: "Chess Club", description: "Old" } }).mockResolvedValueOnce({});
    expect((await call(updateOrg, { orgId: "o1" }, { description: "New" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "org.updated", targetName: "Chess Club", changes: [{ field: "description", from: "Old", to: "New" }] });
    expect(writeOf()[0]).toHaveProperty("Update");
  });
});

describe("events and tiers", () => {
  it("create-event: the event and tiers it was made with", async () => {
    send.mockResolvedValueOnce({});
    const body = { title: "Gala", location: "Hall A", startsAt: FUTURE, endsAt: FUTURE_END, visibility: "public", tiers: [{ name: "General", capacity: 100, nonMemberPriceCents: 15000 }] };
    expect((await call(createEvent, { orgId: "o1" }, body)).statusCode).toBe(201);
    expect(logOf()).toMatchObject({ action: "event.created", targetName: "Gala", details: { status: "draft", startsAt: FUTURE, visibility: "public", tiers: "General (100)" } });
    expect(writeOf()).toHaveLength(3); // event, tier, log
  });
  it("update-event: each edited field before and after, and the answer is the event with the edit applied", async () => {
    send.mockResolvedValueOnce(draftEvent({ description: "Old", location: "Hall A" })).mockResolvedValueOnce({});
    const res = await call(updateEvent, { orgId: "o1", eventId: "e1" }, { description: "New", location: "Hall B" });
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body)).toMatchObject({ eventId: "e1", title: "Gala", description: "New", location: "Hall B", status: "draft", visibility: "public" });
    expect(logOf()).toMatchObject({
      action: "event.updated",
      eventId: "e1",
      changes: [
        { field: "description", from: "Old", to: "New" },
        { field: "location", from: "Hall A", to: "Hall B" },
      ],
    });
  });
  it("update-event: an edit that lost the race is a 409", async () => {
    send.mockResolvedValueOnce(draftEvent()).mockRejectedValueOnce(canceled(["ConditionalCheckFailed", "None"]));
    expect((await call(updateEvent, { orgId: "o1", eventId: "e1" }, { description: "New" })).statusCode).toBe(409);
  });
  it("delete-event: a record of the deleted draft", async () => {
    send.mockResolvedValueOnce(draftEvent()).mockResolvedValueOnce({ Items: [] }).mockResolvedValueOnce({});
    expect((await call(deleteEvent, { orgId: "o1", eventId: "e1" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "event.deleted", targetName: "Gala", details: { startsAt: FUTURE, tiers: 1 } });
  });
  it("set-event-status: publishing is logged in the same transaction; a publish that lost the race is a 409", async () => {
    send.mockResolvedValueOnce(draftEvent()).mockResolvedValueOnce({});
    expect((await call(setEventStatus, { orgId: "o1", eventId: "e1" }, { status: "published" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "event.published", targetName: "Gala" });

    send.mockReset().mockResolvedValueOnce(draftEvent()).mockRejectedValueOnce(canceled(["ConditionalCheckFailed", "None"]));
    expect((await call(setEventStatus, { orgId: "o1", eventId: "e1" }, { status: "published" })).statusCode).toBe(409);
  });
  it("set-event-status: unpublishing is logged LAST, so a failed tier check still says tickets exist", async () => {
    const published = draftEvent({ status: "published" });
    send.mockResolvedValueOnce(published).mockResolvedValueOnce({ Items: [] }).mockResolvedValueOnce({});
    expect((await call(setEventStatus, { orgId: "o1", eventId: "e1" }, { status: "draft" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "event.unpublished" });
    expect(writeOf().at(-1)!.Put!.Item.action).toBe("event.unpublished");

    send.mockReset().mockResolvedValueOnce(published).mockResolvedValueOnce({ Items: [] }).mockRejectedValueOnce(canceled(["None", "ConditionalCheckFailed", "None"]));
    const res = await call(setEventStatus, { orgId: "o1", eventId: "e1" }, { status: "draft" });
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).error).toMatch(/ticket/i);
  });
  it("set-visibility: the visibility and each tier price before and after", async () => {
    send.mockResolvedValueOnce(draftEvent()).mockResolvedValueOnce({});
    const body = { visibility: "both", tiers: [{ tierId: "t1", memberPriceCents: 10000, nonMemberPriceCents: 15000 }] };
    expect((await call(setVisibility, { orgId: "o1", eventId: "e1" }, body)).statusCode).toBe(200);
    expect(logOf()).toMatchObject({
      action: "event.prices_set",
      changes: [
        { field: "visibility", from: "public", to: "both" },
        { field: "General.memberPriceCents", from: null, to: 10000 },
      ],
    });
  });
  it("add-tier: the new tier and what it was made with", async () => {
    send.mockResolvedValueOnce(draftEvent()).mockResolvedValueOnce({});
    expect((await call(addTier, { orgId: "o1", eventId: "e1" }, { name: "VIP", capacity: 10, nonMemberPriceCents: 30000 })).statusCode).toBe(201);
    const log = logOf();
    expect(log).toMatchObject({ action: "tier.added", eventId: "e1", targetName: "VIP", details: { event: "Gala", name: "VIP", capacity: 10, nonMemberPriceCents: 30000 } });
    expect(log.subject).toBe("EVENT#e1");
  });
  it("replace-tier: reads the stored capacity, so a capacity change is logged with both values", async () => {
    send.mockResolvedValueOnce(draftEvent()).mockResolvedValueOnce({ Item: { capacity: 100 } }).mockResolvedValueOnce({});
    expect((await call(replaceTier, { orgId: "o1", eventId: "e1", tierId: "t1" }, { name: "General", capacity: 50, nonMemberPriceCents: 20000 })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({
      action: "tier.replaced",
      tierId: "t1",
      changes: [
        { field: "nonMemberPriceCents", from: 15000, to: 20000 },
        { field: "capacity", from: 100, to: 50 },
      ],
    });
  });
  it("delete-tier: the name of the deleted tier", async () => {
    const twoTiers = draftEvent({ tierSummary: [{ tierId: "t1", name: "General", nonMemberPriceCents: 15000 }, { tierId: "t2", name: "VIP", nonMemberPriceCents: 30000 }] });
    send.mockResolvedValueOnce(twoTiers).mockResolvedValueOnce({});
    expect((await call(deleteTier, { orgId: "o1", eventId: "e1", tierId: "t2" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "tier.deleted", tierId: "t2", targetName: "VIP" });
  });
  it("recall-event: who recalled it and the reason the students were told", async () => {
    send.mockResolvedValueOnce(draftEvent({ status: "published" })).mockResolvedValueOnce({});
    expect((await call(recallEvent, { orgId: "o1", eventId: "e1" }, { reason: "The venue flooded" })).statusCode).toBe(200);
    expect(logOf()).toMatchObject({ action: "event.recalled", targetName: "Gala", details: { reason: "The venue flooded" } });
  });
});

describe("GET /orgs/{orgId}/logs", () => {
  const entry = { PK: "ORGLOG#o1", SK: "2030-01-01T02:00:00.000Z-1a2b3c4d", id: "2030-01-01T02:00:00.000Z-1a2b3c4d", createdAt: "2030-01-01T02:00:00.000Z", action: "member.approved", actorId: "ben", actorName: "Ben Cruz", userId: "ana", targetName: "Ana Reyes" };

  it("needs logs.view in the org, and answers the entries newest first with a sentence each", async () => {
    send.mockResolvedValueOnce({ Items: [entry], LastEvaluatedKey: { PK: entry.PK, SK: entry.SK } });
    const res = await call(listOrgLogs, { orgId: "o1" });
    expect(res.statusCode).toBe(200);
    expect(requireOrgAccess).toHaveBeenCalledWith("o1", "ben", "logs.view", { whileInactive: true });
    const body = JSON.parse(res.body);
    expect(body.entries).toEqual([
      { id: entry.id, at: entry.createdAt, action: "member.approved", text: "Ben Cruz approved Ana Reyes's application.", actorId: "ben", actorName: "Ben Cruz", refs: { userId: "ana" }, changes: [], details: {} },
    ]);
    expect(typeof body.nextCursor).toBe("string");
    const q = send.mock.calls[0]![0].input;
    expect(q).toMatchObject({ ExpressionAttributeValues: { ":pk": "ORGLOG#o1" }, ScanIndexForward: false, Limit: 20 });
  });
  it("is refused without logs.view", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    expect((await call(listOrgLogs, { orgId: "o1" })).statusCode).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });
  it("the global admin gets no shortcut: the same logs.view check, and a 403 without it", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    const res = await call(listOrgLogs, { orgId: "o1" }, undefined, { groups: "[admin student]" });
    expect(res.statusCode).toBe(403);
    expect(requireOrgAccess).toHaveBeenCalledWith("o1", "ben", "logs.view", { whileInactive: true });
    expect(send).not.toHaveBeenCalled();
  });
  it("pages with ?limit and ?cursor; a bad limit or cursor is a 400", async () => {
    const cursor = Buffer.from(JSON.stringify({ PK: "ORGLOG#o1", SK: "x" })).toString("base64url");
    send.mockResolvedValueOnce({ Items: [] });
    expect((await call(listOrgLogs, { orgId: "o1" }, undefined, { qs: { limit: "5", cursor } })).statusCode).toBe(200);
    expect(send.mock.calls[0]![0].input).toMatchObject({ Limit: 5, ExclusiveStartKey: { PK: "ORGLOG#o1", SK: "x" } });
    expect((await call(listOrgLogs, { orgId: "o1" }, undefined, { qs: { limit: "0" } })).statusCode).toBe(400);
    expect((await call(listOrgLogs, { orgId: "o1" }, undefined, { qs: { cursor: "nope" } })).statusCode).toBe(400);
    send.mockRejectedValueOnce(Object.assign(new Error("bad key"), { name: "ValidationException" }));
    expect((await call(listOrgLogs, { orgId: "o1" }, undefined, { qs: { cursor } })).statusCode).toBe(400);
  });
});

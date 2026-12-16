import { beforeEach, describe, expect, it, vi } from "vitest";

// delete-event and the event cover: a deleted draft's cover file is deleted too, and only after the event is gone. The
// table, the file delete and the permission check are replaced.
const ddbSend = vi.hoisted(() => vi.fn());
const deleteQuietly = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send: ddbSend },
}));
vi.mock("../../src/lib/core/s3", () => ({ deleteQuietly }));
vi.mock("../../src/lib/orgs/org-access", () => ({ requireOrgAccess }));
import { handler } from "../../src/handlers/delete-event";

type Res = { statusCode: number; body: string };
type Cmd = { constructor: { name: string } };
const call = () =>
  handler({
    pathParameters: { orgId: "o1", eventId: "e1" },
    requestContext: { authorizer: { jwt: { claims: { sub: "officer-sub" } } } },
  } as never) as Promise<Res>;

// Every handler with ids in its path refuses one that could never be real before reading anything.
describe("an id in the path", () => {
  it("longer than 64 characters is a 400, and nothing is read", async () => {
    ddbSend.mockReset();
    const res = (await handler({
      pathParameters: { orgId: "o1", eventId: "e".repeat(65) },
      requestContext: { authorizer: { jwt: { claims: { sub: "officer-sub" } } } },
    } as never)) as Res;
    expect(res.statusCode).toBe(400);
    expect(JSON.parse(res.body)).toEqual({ error: "eventId: invalid" });
    expect(ddbSend).not.toHaveBeenCalled();
    expect(requireOrgAccess).not.toHaveBeenCalled();
  });
});

let stored: Record<string, unknown>;
let transactError: Error | undefined;
let order: string[];

beforeEach(() => {
  stored = { eventId: "e1", orgId: "o1", status: "draft", updatedAt: "t1", tierSummary: [{ tierId: "t" }] };
  transactError = undefined;
  order = [];
  ddbSend.mockReset().mockImplementation(async (cmd: Cmd) => {
    order.push(cmd.constructor.name);
    if (cmd.constructor.name === "GetCommand") return { Item: stored };
    if (cmd.constructor.name === "QueryCommand") return { Items: [] };
    if (cmd.constructor.name === "TransactWriteCommand") {
      if (transactError) throw transactError;
      return {};
    }
    throw new Error(`unexpected ${cmd.constructor.name}`);
  });
  deleteQuietly.mockReset().mockImplementation(async (key: string) => void order.push(`deleteQuietly ${key}`));
  requireOrgAccess.mockReset().mockResolvedValue({ ok: true, access: {} });
});

describe("delete-event and the cover file", () => {
  it("a draft with a cover: the event goes first, then its cover file", async () => {
    stored = { ...stored, coverKey: "media/abc" };
    const res = await call();
    expect(res.statusCode).toBe(200);
    expect(order).toEqual(["GetCommand", "QueryCommand", "TransactWriteCommand", "deleteQuietly media/abc"]);
  });

  it("a draft without a cover deletes no file", async () => {
    expect((await call()).statusCode).toBe(200);
    expect(deleteQuietly).not.toHaveBeenCalled();
  });

  it("a failed delete (the draft changed) keeps the cover file", async () => {
    stored = { ...stored, coverKey: "media/abc" };
    transactError = Object.assign(new Error("x"), { name: "TransactionCanceledException" });
    expect((await call()).statusCode).toBe(409);
    expect(deleteQuietly).not.toHaveBeenCalled();
  });
});

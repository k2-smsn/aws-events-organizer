import { beforeEach, describe, expect, it, vi } from "vitest";

// The parts of the demo reset in lib/account/demo-reset.ts. DynamoDB, Cognito and S3 are replaced by fakes that record each call.
const send = vi.hoisted(() => vi.fn());
const cognitoSend = vi.hoisted(() => vi.fn());
const s3Send = vi.hoisted(() => vi.fn());
vi.mock("../../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/lib/core/db")>()),
  ddb: { send },
}));
vi.mock("../../../src/lib/core/s3", () => ({ s3: { send: s3Send } }));
vi.mock("@aws-sdk/client-cognito-identity-provider", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@aws-sdk/client-cognito-identity-provider")>()),
  CognitoIdentityProviderClient: class {
    send = cognitoSend;
  },
}));
import { batchWrite, deleteOtherUsers, ensurePersona, lockPut, personaProblem, takeLock, wipeMedia, wipeTable } from "../../../src/lib/account/demo-reset";
import { PERSONAS } from "../../../src/lib/account/demo-seed";

type Cmd = { constructor: { name: string }; input: Record<string, unknown> };
const NOW = "2026-12-06T04:00:00.000Z";
const ccf = () => Object.assign(new Error("ccf"), { name: "ConditionalCheckFailedException" });
const notFound = () => Object.assign(new Error("nf"), { name: "UserNotFoundException" });
const names = (mock: typeof send) => mock.mock.calls.map((c) => (c[0] as Cmd).constructor.name);
const inputs = (mock: typeof send, name: string) => mock.mock.calls.map((c) => c[0] as Cmd).filter((c) => c.constructor.name === name).map((c) => c.input);
const user = (sub: string, email: string) => ({ UserAttributes: [{ Name: "sub", Value: sub }, { Name: "email", Value: email }] });
const ben = PERSONAS.find((p) => p.key === "director")!;

beforeEach(() => {
  send.mockReset().mockResolvedValue({});
  cognitoSend.mockReset().mockResolvedValue({});
  s3Send.mockReset().mockResolvedValue({});
});

describe("the lock", () => {
  it("is taken when free or run out, for 5 minutes", async () => {
    expect(await takeLock(NOW)).toBe(true);
    const put = inputs(send, "PutCommand")[0];
    expect(put).toEqual(lockPut(NOW));
    expect((put.Item as Record<string, unknown>).lockedUntil).toBe("2026-12-06T04:05:00.000Z");
    expect(put.ConditionExpression).toBe("attribute_not_exists(#pk) OR #until < :now");
  });

  it("a lock held by another run gives false; any other error is thrown", async () => {
    send.mockRejectedValueOnce(ccf()).mockRejectedValueOnce(new Error("boom"));
    expect(await takeLock(NOW)).toBe(false);
    await expect(takeLock(NOW)).rejects.toThrow("boom");
  });
});

describe("batchWrite", () => {
  it("sends groups of 25", async () => {
    await batchWrite(Array.from({ length: 60 }, (_, i) => ({ PutRequest: { Item: { PK: `p${i}`, SK: "s" } } })));
    const sizes = inputs(send, "BatchWriteCommand").map((i) => (Object.values(i.RequestItems as object)[0] as unknown[]).length);
    expect(sizes).toEqual([25, 25, 10]);
  });

  it("sends unprocessed items again until DynamoDB takes them", async () => {
    vi.useFakeTimers();
    const left = [{ PutRequest: { Item: { PK: "p1", SK: "s" } } }];
    send.mockResolvedValueOnce({ UnprocessedItems: { [process.env.TABLE_NAME ?? "undefined"]: left } }).mockResolvedValueOnce({});
    const done = batchWrite([{ PutRequest: { Item: { PK: "p0", SK: "s" } } }, ...left]);
    await vi.runAllTimersAsync();
    await done;
    vi.useRealTimers();
    const sent = inputs(send, "BatchWriteCommand").map((i) => Object.values(i.RequestItems as object)[0]);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(left);
  });
});

describe("wipeTable", () => {
  it("deletes every item of every page except the lock, by key", async () => {
    send
      .mockResolvedValueOnce({ Items: [{ PK: "USER#a", SK: "PROFILE" }, { PK: "DEMO#LOCK", SK: "LOCK" }], LastEvaluatedKey: { PK: "USER#a", SK: "PROFILE" } })
      .mockResolvedValueOnce({}) // the batch of page 1
      .mockResolvedValueOnce({ Items: [{ PK: "ORG#o", SK: "META" }] })
      .mockResolvedValueOnce({});
    expect(await wipeTable()).toBe(2);
    const scans = inputs(send, "ScanCommand");
    expect(scans[0]).toMatchObject({ ConsistentRead: true });
    expect(scans[1].ExclusiveStartKey).toEqual({ PK: "USER#a", SK: "PROFILE" });
    const deletes = inputs(send, "BatchWriteCommand").flatMap((i) => Object.values(i.RequestItems as object)[0] as unknown[]);
    expect(deletes).toEqual([{ DeleteRequest: { Key: { PK: "USER#a", SK: "PROFILE" } } }, { DeleteRequest: { Key: { PK: "ORG#o", SK: "META" } } }]);
  });
});

describe("wipeMedia", () => {
  it("deletes everything under media/ and incoming/, page by page", async () => {
    s3Send
      .mockResolvedValueOnce({ Contents: [{ Key: "media/a" }], IsTruncated: true, NextContinuationToken: "t1" })
      .mockResolvedValueOnce({}) // delete
      .mockResolvedValueOnce({ Contents: [{ Key: "media/b" }, { Key: "media/c" }], IsTruncated: false })
      .mockResolvedValueOnce({}) // delete
      .mockResolvedValueOnce({ Contents: [] }); // incoming/ is empty
    expect(await wipeMedia("bucket")).toBe(3);
    expect(inputs(s3Send, "ListObjectsV2Command").map((i) => [i.Prefix, i.ContinuationToken])).toEqual([
      ["media/", undefined],
      ["media/", "t1"],
      ["incoming/", undefined],
    ]);
    expect(inputs(s3Send, "DeleteObjectsCommand")[1]).toEqual({ Bucket: "bucket", Delete: { Objects: [{ Key: "media/b" }, { Key: "media/c" }], Quiet: true } });
  });
});

describe("ensurePersona", () => {
  it("an existing account keeps its id: only the password and the groups are set", async () => {
    cognitoSend.mockResolvedValueOnce(user("sub-ben", ben.email));
    expect(await ensurePersona("pool", ben, "pw")).toBe("sub-ben");
    expect(names(cognitoSend)).toEqual(["AdminGetUserCommand", "AdminSetUserPasswordCommand", "AdminAddUserToGroupCommand"]);
    expect(inputs(cognitoSend, "AdminSetUserPasswordCommand")[0]).toEqual({ UserPoolId: "pool", Username: ben.email, Password: "pw", Permanent: true });
  });

  it("a missing account is created without an email, verified, and made usable", async () => {
    cognitoSend.mockRejectedValueOnce(notFound()).mockResolvedValueOnce({ User: { Attributes: [{ Name: "sub", Value: "sub-new" }] } });
    const admin = PERSONAS.find((p) => p.key === "admin")!;
    expect(await ensurePersona("pool", admin, "pw")).toBe("sub-new");
    expect(inputs(cognitoSend, "AdminCreateUserCommand")[0]).toMatchObject({
      Username: admin.email,
      MessageAction: "SUPPRESS",
      UserAttributes: [
        { Name: "email", Value: admin.email },
        { Name: "email_verified", Value: "true" },
        { Name: "name", Value: admin.name },
      ],
    });
    expect(inputs(cognitoSend, "AdminAddUserToGroupCommand").map((i) => i.GroupName)).toEqual(["student", "admin"]);
  });

  it("any other Cognito error is thrown", async () => {
    cognitoSend.mockRejectedValueOnce(new Error("throttled"));
    await expect(ensurePersona("pool", ben, "pw")).rejects.toThrow("throttled");
  });
});

describe("deleteOtherUsers", () => {
  it("deletes every user that is not a demo account, on every page", async () => {
    const u = (name: string, sub: string) => ({ Username: name, Attributes: [{ Name: "sub", Value: sub }] });
    cognitoSend
      .mockResolvedValueOnce({ Users: [u("keep-1", "s1"), u("old-1", "x1")], PaginationToken: "p2" })
      .mockResolvedValueOnce({}) // delete old-1
      .mockResolvedValueOnce({ Users: [u("old-2", "x2"), u("keep-2", "s2")] })
      .mockResolvedValueOnce({}); // delete old-2
    expect(await deleteOtherUsers("pool", ["s1", "s2"])).toBe(2);
    expect(inputs(cognitoSend, "AdminDeleteUserCommand").map((i) => i.Username)).toEqual(["old-1", "old-2"]);
    expect(inputs(cognitoSend, "ListUsersCommand")[1].PaginationToken).toBe("p2");
  });
});

describe("personaProblem", () => {
  const allWhole = () => {
    for (const p of PERSONAS) {
      cognitoSend.mockResolvedValueOnce(user(`sub-${p.key}`, p.email));
      send.mockResolvedValueOnce({ Item: { email: p.email } });
    }
  };

  it("null when every account exists with its email and its profile", async () => {
    allWhole();
    expect(await personaProblem("pool")).toBeNull();
    expect(inputs(send, "GetCommand")[0]).toMatchObject({ Key: { PK: "USER#sub-admin", SK: "PROFILE" }, ConsistentRead: true });
  });

  it("a missing account", async () => {
    cognitoSend.mockResolvedValueOnce(user("sub-admin", "admin@example.com")).mockRejectedValueOnce(notFound());
    send.mockResolvedValueOnce({ Item: { email: "admin@example.com" } });
    expect(await personaProblem("pool")).toBe("director@example.com is missing");
  });

  it("an account whose email changed", async () => {
    cognitoSend.mockResolvedValueOnce(user("sub-admin", "someone@else.com"));
    expect(await personaProblem("pool")).toBe("admin@example.com has another email");
  });

  it("a tombstone or missing profile (a deletion that has not finished)", async () => {
    cognitoSend.mockResolvedValueOnce(user("sub-admin", "admin@example.com"));
    send.mockResolvedValueOnce({ Item: { name: "Deleted user" } });
    expect(await personaProblem("pool")).toBe("admin@example.com has no profile");
  });
});

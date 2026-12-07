import { beforeEach, describe, expect, it, vi } from "vitest";

// The three image handlers, tested as API Gateway would call them: the table, S3, the clean-up delete and the permission
// check are replaced; the real rules (image-upload, image-check, s3-post-policy) run.
const ddbSend = vi.hoisted(() => vi.fn());
const s3Send = vi.hoisted(() => vi.fn());
const deleteQuietly = vi.hoisted(() => vi.fn());
const requireOrgAccess = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/core/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/db")>()),
  ddb: { send: ddbSend },
}));
vi.mock("../../src/lib/core/s3", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/core/s3")>()),
  s3: { send: s3Send },
  deleteQuietly,
  MEDIA_BUCKET: "media-bucket",
}));
vi.mock("../../src/lib/orgs/org-access", () => ({ requireOrgAccess }));
import { handler as createUpload } from "../../src/handlers/create-image-upload";
import { handler as finishUpload } from "../../src/handlers/finish-image-upload";
import { handler as removeImage } from "../../src/handlers/remove-image";

const ORG = "o1";
const CALLER = "officer-sub";
const ID = "5b1f8f0e-1111-4222-8333-444455556666";
const MEDIA = "https://d123.cloudfront.net";

type Res = { statusCode: number; body: string };
type Cmd = { constructor: { name: string }; input: Record<string, unknown> };
const body = (res: Res) => JSON.parse(res.body) as Record<string, unknown>;
const call = (h: typeof createUpload, routeKey: string, requestBody: unknown, orgId: string | null = ORG) =>
  h({
    routeKey,
    pathParameters: orgId === null ? {} : { orgId },
    body: typeof requestBody === "string" ? requestBody : JSON.stringify(requestBody),
    requestContext: { authorizer: { jwt: { claims: { sub: CALLER } } } },
  } as never) as Promise<Res>;
const named = (name: string) => Object.assign(new Error(name), { name });
// The image write is a transaction (12b): item 0 changes the item, item 1 is the activity log entry.
const canceledWrite = () => Object.assign(named("TransactionCanceledException"), { CancellationReasons: [{ Code: "ConditionalCheckFailed" }, { Code: "None" }] });
const imageWrite = () => {
  const write = ddbSend.mock.calls.map((c) => c[0] as Cmd).find((c) => c.constructor.name === "TransactWriteCommand")!;
  return (write.input.TransactItems as { Update: Record<string, unknown> }[])[0].Update;
};
const logWrite = () => {
  const write = ddbSend.mock.calls.map((c) => c[0] as Cmd).find((c) => c.constructor.name === "TransactWriteCommand")!;
  return (write.input.TransactItems as { Put: { Item: Record<string, unknown> } }[])[1].Put.Item;
};

// A valid 256 x 256 PNG header.
const be32 = (n: number) => [(n >>> 24) & 0xff, (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff];
const png = (w: number, h: number) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be32(13), 0x49, 0x48, 0x44, 0x52, ...be32(w), ...be32(h), 8, 6, 0, 0, 0, 0, 0, 0, 0]);

// The "org item" and the "uploaded file", and what the update does (default: it works).
let org: Record<string, unknown> | undefined;
let upload: { bytes: Uint8Array; type: string; tag: string } | Error;
let updateError: Error | undefined;
let orgAfterUpdate: Record<string, unknown> | undefined; // what a read after a failed update sees (default: the same org)
let updated: boolean;
let order: string[];

beforeEach(() => {
  org = { orgId: ORG, name: "Chess Club" };
  upload = { bytes: png(256, 256), type: "image/png", tag: `org/${ORG}/logo` };
  updateError = undefined;
  orgAfterUpdate = undefined;
  updated = false;
  order = [];
  ddbSend.mockReset().mockImplementation(async (cmd: Cmd) => {
    order.push(cmd.constructor.name);
    if (cmd.constructor.name === "GetCommand") return { Item: updated && orgAfterUpdate ? orgAfterUpdate : org };
    if (cmd.constructor.name === "TransactWriteCommand") {
      updated = true;
      if (updateError) throw updateError;
      return {};
    }
    throw new Error(`unexpected ${cmd.constructor.name}`);
  });
  s3Send.mockReset().mockImplementation(async (cmd: Cmd) => {
    order.push(`${cmd.constructor.name} ${String(cmd.input.Key)}`);
    if (cmd.constructor.name === "GetObjectCommand") {
      if (upload instanceof Error) throw upload;
      const u = upload;
      return { Body: { transformToByteArray: async () => u.bytes }, ContentType: u.type, Metadata: { target: u.tag } };
    }
    return {};
  });
  deleteQuietly.mockReset().mockImplementation(async (key: string) => void order.push(`deleteQuietly ${key}`));
  requireOrgAccess.mockReset().mockResolvedValue({ ok: true, access: {} });
  process.env.MEDIA_URL = MEDIA;
  process.env.AWS_ACCESS_KEY_ID = "ASIAEXAMPLE";
  process.env.AWS_SECRET_ACCESS_KEY = "secret";
  process.env.AWS_SESSION_TOKEN = "session-token";
  process.env.AWS_REGION = "ap-southeast-2";
});

const UPLOAD_URL = "POST /orgs/{orgId}/logo/upload-url";
const FINISH = "POST /orgs/{orgId}/logo";
const REMOVE = "DELETE /orgs/{orgId}/logo";

describe("create-image-upload", () => {
  it("400 without an org id, before any check", async () => {
    expect((await call(createUpload, UPLOAD_URL, { contentType: "image/png" }, null)).statusCode).toBe(400);
    expect(requireOrgAccess).not.toHaveBeenCalled();
  });

  it("needs org.settings.edit in this org; a refusal is passed on", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    expect((await call(createUpload, UPLOAD_URL, { contentType: "image/png" })).statusCode).toBe(403);
    expect(requireOrgAccess).toHaveBeenCalledWith(ORG, CALLER, "org.settings.edit");
  });

  it("400 for a body that is not JSON or a type that is not accepted", async () => {
    expect((await call(createUpload, UPLOAD_URL, "nope")).statusCode).toBe(400);
    for (const contentType of [undefined, "image/gif", "image/svg+xml"]) {
      const res = await call(createUpload, UPLOAD_URL, { contentType });
      expect(res.statusCode).toBe(400);
      expect(body(res).error).toBe("contentType must be image/png, image/jpeg or image/webp");
    }
  });

  it("404 when the org does not exist: no form is handed out", async () => {
    org = undefined;
    const res = await call(createUpload, UPLOAD_URL, { contentType: "image/png" });
    expect(res.statusCode).toBe(404);
    expect(body(res).error).toBe("Org not found");
  });

  it("returns a signed form for incoming/<new id>, tagged with the target, and only reads", async () => {
    const before = Date.now();
    const res = await call(createUpload, UPLOAD_URL, { contentType: "image/webp" });
    expect(res.statusCode).toBe(200);
    const b = body(res) as { uploadId: string; url: string; fields: Record<string, string>; maxBytes: number; expiresAt: string };
    expect(b.uploadId).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.url).toBe("https://media-bucket.s3.ap-southeast-2.amazonaws.com/");
    expect(b.maxBytes).toBe(2_097_152);
    expect(b.fields).toMatchObject({
      key: `incoming/${b.uploadId}`,
      "Content-Type": "image/webp",
      "x-amz-meta-target": "org/o1/logo",
      "x-amz-security-token": "session-token",
    });
    expect(b.fields["x-amz-credential"]).toMatch(/^ASIAEXAMPLE\/\d{8}\/ap-southeast-2\/s3\/aws4_request$/);
    const ms = Date.parse(b.expiresAt) - before;
    expect(ms).toBeGreaterThanOrEqual(299_000);
    expect(ms).toBeLessThanOrEqual(301_000);
    expect(order).toEqual(["GetCommand"]);
  });

  it("two requests get two different upload ids", async () => {
    const a = body(await call(createUpload, UPLOAD_URL, { contentType: "image/png" })).uploadId;
    const b = body(await call(createUpload, UPLOAD_URL, { contentType: "image/png" })).uploadId;
    expect(a).not.toBe(b);
  });
});

describe("finish-image-upload", () => {
  it("400 for a missing or malformed upload id, before S3 is asked", async () => {
    for (const uploadId of [undefined, "x", `../${ID}`]) expect((await call(finishUpload, FINISH, { uploadId })).statusCode).toBe(400);
    expect((await call(finishUpload, FINISH, "{")).statusCode).toBe(400);
    expect(s3Send).not.toHaveBeenCalled();
  });

  it("a permission refusal is passed on and nothing is read", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    expect((await call(finishUpload, FINISH, { uploadId: ID })).statusCode).toBe(403);
    expect(ddbSend).not.toHaveBeenCalled();
  });

  it("404 when the org does not exist", async () => {
    org = undefined;
    expect((await call(finishUpload, FINISH, { uploadId: ID })).statusCode).toBe(404);
    expect(s3Send).not.toHaveBeenCalled();
  });

  it("404 when the upload is missing (never posted, finished already, or expired)", async () => {
    upload = named("NoSuchKey");
    const res = await call(finishUpload, FINISH, { uploadId: ID });
    expect(res.statusCode).toBe(404);
    expect(order).toEqual(["GetCommand", `GetObjectCommand incoming/${ID}`]);
  });

  it("any other S3 error is a real failure", async () => {
    upload = named("AccessDenied");
    await expect(call(finishUpload, FINISH, { uploadId: ID })).rejects.toThrow("AccessDenied");
  });

  it("an upload made for another target is not found and left alone", async () => {
    upload = { bytes: png(256, 256), type: "image/png", tag: "org/other/logo" };
    expect((await call(finishUpload, FINISH, { uploadId: ID })).statusCode).toBe(404);
    expect(deleteQuietly).not.toHaveBeenCalled();
  });

  it("a bad file is deleted and refused with the reason; nothing is copied or written", async () => {
    upload = { bytes: png(32, 32), type: "image/png", tag: `org/${ORG}/logo` };
    const res = await call(finishUpload, FINISH, { uploadId: ID });
    expect(res.statusCode).toBe(400);
    expect(body(res).error).toBe("The image is 32 x 32 pixels; each side must be 64 to 4096");
    expect(order).toEqual(["GetCommand", `GetObjectCommand incoming/${ID}`, `deleteQuietly incoming/${ID}`]);
  });

  it("a file whose content is not the declared type is refused", async () => {
    upload = { bytes: png(256, 256), type: "image/jpeg", tag: `org/${ORG}/logo` };
    expect(body(await call(finishUpload, FINISH, { uploadId: ID })).error).toBe("The file is image/png, not image/jpeg");
  });

  it("first logo: copy to media/<id> with the cache header, delete incoming, then the conditional write", async () => {
    const res = await call(finishUpload, FINISH, { uploadId: ID });
    expect(res.statusCode).toBe(200);
    expect(body(res)).toEqual({ orgId: ORG, logoUrl: `${MEDIA}/media/${ID}`, width: 256, height: 256, contentType: "image/png" });
    expect(order).toEqual([
      "GetCommand",
      `GetObjectCommand incoming/${ID}`,
      `CopyObjectCommand media/${ID}`,
      `DeleteObjectCommand incoming/${ID}`,
      "TransactWriteCommand",
    ]);
    const copy = s3Send.mock.calls.map((c) => c[0] as Cmd).find((c) => c.constructor.name === "CopyObjectCommand")!;
    expect(copy.input).toEqual({
      Bucket: "media-bucket",
      CopySource: `media-bucket/incoming/${ID}`,
      Key: `media/${ID}`,
      MetadataDirective: "REPLACE",
      ContentType: "image/png",
      CacheControl: "public, max-age=31536000, immutable",
    });
    const update = imageWrite();
    expect(update.ConditionExpression).toBe("attribute_exists(PK) AND attribute_not_exists(#img)");
    expect(update.Key).toEqual({ PK: `ORG#${ORG}`, SK: "META" });
    expect(logWrite()).toMatchObject({ PK: `ORGLOG#${ORG}`, action: "org.logo_set", actorId: CALLER, targetName: "Chess Club", subject: "ORG" });
  });

  it("replacing: the previous logo is deleted only after the new key is saved", async () => {
    org = { ...org, logoKey: "media/old" };
    expect((await call(finishUpload, FINISH, { uploadId: ID })).statusCode).toBe(200);
    expect(order.slice(-2)).toEqual(["TransactWriteCommand", "deleteQuietly media/old"]);
    const update = imageWrite();
    expect(update.ConditionExpression).toBe("attribute_exists(PK) AND #img = :old");
  });

  it("409 when someone changed the logo in between: the new copy is removed and the old logo is kept", async () => {
    org = { ...org, logoKey: "media/old" };
    updateError = canceledWrite();
    const res = await call(finishUpload, FINISH, { uploadId: ID });
    expect(res.statusCode).toBe(409);
    expect(deleteQuietly.mock.calls).toEqual([[`media/${ID}`]]);
    expect(order.slice(-3)).toEqual(["TransactWriteCommand", "GetCommand", `deleteQuietly media/${ID}`]);
  });

  it("the same upload finished twice at once: the second sees its own key saved and succeeds without deleting it", async () => {
    org = { ...org, logoKey: "media/old" };
    updateError = canceledWrite();
    orgAfterUpdate = { ...org, logoKey: `media/${ID}` };
    const res = await call(finishUpload, FINISH, { uploadId: ID });
    expect(res.statusCode).toBe(200);
    expect(body(res).logoUrl).toBe(`${MEDIA}/media/${ID}`);
    expect(deleteQuietly.mock.calls).toEqual([["media/old"]]); // never the saved file
  });

  it("any other write error is a real failure", async () => {
    updateError = named("ProvisionedThroughputExceededException");
    await expect(call(finishUpload, FINISH, { uploadId: ID })).rejects.toThrow();
  });
});

describe("remove-image", () => {
  it("a permission refusal is passed on", async () => {
    requireOrgAccess.mockResolvedValueOnce({ ok: false, response: { statusCode: 403, body: "{}" } });
    expect((await call(removeImage, REMOVE, undefined)).statusCode).toBe(403);
    expect(requireOrgAccess).toHaveBeenCalledWith(ORG, CALLER, "org.settings.edit");
  });

  it("404 when the org does not exist", async () => {
    org = undefined;
    expect((await call(removeImage, REMOVE, undefined)).statusCode).toBe(404);
  });

  it("no logo: 200 and nothing changes", async () => {
    const res = await call(removeImage, REMOVE, undefined);
    expect(res.statusCode).toBe(200);
    expect(body(res)).toEqual({ orgId: ORG, logoUrl: null });
    expect(order).toEqual(["GetCommand"]);
  });

  it("a logo: the item stops pointing at it first, then the file is deleted", async () => {
    org = { ...org, logoKey: "media/old" };
    const res = await call(removeImage, REMOVE, undefined);
    expect(res.statusCode).toBe(200);
    expect(order).toEqual(["GetCommand", "TransactWriteCommand", "deleteQuietly media/old"]);
    const update = imageWrite();
    expect(update.ConditionExpression).toBe("#img = :old");
    expect(logWrite()).toMatchObject({ action: "org.logo_removed", actorId: CALLER });
  });

  it("409 when another logo took its place in between, and nothing is deleted", async () => {
    org = { ...org, logoKey: "media/old" };
    updateError = canceledWrite();
    orgAfterUpdate = { ...org, logoKey: "media/newer" };
    expect((await call(removeImage, REMOVE, undefined)).statusCode).toBe(409);
    expect(deleteQuietly).not.toHaveBeenCalled();
  });

  it("removed twice at once: the second finds it gone and answers 200, deleting nothing", async () => {
    org = { ...org, logoKey: "media/old" };
    updateError = canceledWrite();
    orgAfterUpdate = { orgId: ORG, name: "Chess Club" };
    const res = await call(removeImage, REMOVE, undefined);
    expect(res.statusCode).toBe(200);
    expect(body(res)).toEqual({ orgId: ORG, logoUrl: null });
    expect(deleteQuietly).not.toHaveBeenCalled();
  });
});

// Event covers run through the same three handlers; only what differs from the logo is tested here.
describe("event cover", () => {
  const EVENT = "e1";
  const COVER_UPLOAD_URL = "POST /orgs/{orgId}/events/{eventId}/cover/upload-url";
  const COVER_FINISH = "POST /orgs/{orgId}/events/{eventId}/cover";
  const COVER_REMOVE = "DELETE /orgs/{orgId}/events/{eventId}/cover";
  const callCover = (h: typeof createUpload, routeKey: string, requestBody: unknown) =>
    h({
      routeKey,
      pathParameters: { orgId: ORG, eventId: EVENT },
      body: JSON.stringify(requestBody),
      requestContext: { authorizer: { jwt: { claims: { sub: CALLER } } } },
    } as never) as Promise<Res>;

  beforeEach(() => {
    org = { eventId: EVENT, orgId: ORG, status: "published" }; // the event META item
    upload = { bytes: png(1200, 400), type: "image/png", tag: `event/${EVENT}/cover` };
  });

  it("upload-url needs events.manage and tags the form with the event", async () => {
    const res = await callCover(createUpload, COVER_UPLOAD_URL, { contentType: "image/jpeg" });
    expect(res.statusCode).toBe(200);
    expect(requireOrgAccess).toHaveBeenCalledWith(ORG, CALLER, "events.manage");
    expect((body(res).fields as Record<string, string>)["x-amz-meta-target"]).toBe("event/e1/cover");
    const get = ddbSend.mock.calls[0][0] as Cmd;
    expect(get.input.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
  });

  it("an event of another org is not found, and no form is handed out", async () => {
    org = { eventId: EVENT, orgId: "o2", status: "published" };
    const res = await callCover(createUpload, COVER_UPLOAD_URL, { contentType: "image/png" });
    expect(res.statusCode).toBe(404);
    expect(body(res).error).toBe("Event not found");
  });

  it("a recalled event gets no new cover: upload-url and finish answer 409 before S3 is touched", async () => {
    org = { eventId: EVENT, orgId: ORG, status: "recalled" };
    expect((await callCover(createUpload, COVER_UPLOAD_URL, { contentType: "image/png" })).statusCode).toBe(409);
    expect((await callCover(finishUpload, COVER_FINISH, { uploadId: ID })).statusCode).toBe(409);
    expect(s3Send).not.toHaveBeenCalled();
  });

  it("finish saves coverKey on the event and answers with both ids and the cover URL", async () => {
    const res = await callCover(finishUpload, COVER_FINISH, { uploadId: ID });
    expect(res.statusCode).toBe(200);
    expect(body(res)).toEqual({ orgId: ORG, eventId: EVENT, coverUrl: `${MEDIA}/media/${ID}`, width: 1200, height: 400, contentType: "image/png" });
    const update = imageWrite();
    expect(update.Key).toEqual({ PK: "EVENT#e1", SK: "META" });
    expect(update.ExpressionAttributeNames).toEqual({ "#img": "coverKey", "#u": "updatedAt" });
    expect(logWrite()).toMatchObject({ action: "event.cover_set", eventId: "e1", subject: "EVENT#e1" });
  });

  it("a logo upload cannot be finished as a cover", async () => {
    upload = { bytes: png(1200, 400), type: "image/png", tag: `org/${ORG}/logo` };
    expect((await callCover(finishUpload, COVER_FINISH, { uploadId: ID })).statusCode).toBe(404);
  });

  it("a cover with a side under 200 pixels is refused", async () => {
    upload = { bytes: png(1200, 150), type: "image/png", tag: `event/${EVENT}/cover` };
    const res = await callCover(finishUpload, COVER_FINISH, { uploadId: ID });
    expect(res.statusCode).toBe(400);
    expect(body(res).error).toBe("The image is 1200 x 150 pixels; each side must be 200 to 4096");
  });

  it("a recalled event may still lose its cover", async () => {
    org = { eventId: EVENT, orgId: ORG, status: "recalled", coverKey: "media/old" };
    const res = await callCover(removeImage, COVER_REMOVE, undefined);
    expect(res.statusCode).toBe(200);
    expect(body(res)).toEqual({ orgId: ORG, eventId: EVENT, coverUrl: null });
    expect(order).toEqual(["GetCommand", "TransactWriteCommand", "deleteQuietly media/old"]);
  });

  it("remove on another org's event is not found and changes nothing", async () => {
    org = { eventId: EVENT, orgId: "o2", status: "draft", coverKey: "media/old" };
    expect((await callCover(removeImage, COVER_REMOVE, undefined)).statusCode).toBe(404);
    expect(order).toEqual(["GetCommand"]);
  });
});

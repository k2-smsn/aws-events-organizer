import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { deleteQuietly, isMissingObject, runtimeCredentials, runtimeRegion, s3 } from "../../../src/lib/core/s3";

const named = (name: string) => Object.assign(new Error(name), { name });

describe("isMissingObject", () => {
  it("NoSuchKey and NotFound mean missing; anything else is a real error", () => {
    expect(isMissingObject(named("NoSuchKey"))).toBe(true);
    expect(isMissingObject(named("NotFound"))).toBe(true);
    expect(isMissingObject(named("AccessDenied"))).toBe(false);
    expect(isMissingObject("NoSuchKey")).toBe(false);
  });
});

describe("runtime credentials", () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });

  it("reads the role credentials and region Lambda puts in the environment", () => {
    process.env.AWS_ACCESS_KEY_ID = "ASIA1";
    process.env.AWS_SECRET_ACCESS_KEY = "secret";
    process.env.AWS_SESSION_TOKEN = "token";
    process.env.AWS_REGION = "ap-southeast-2";
    expect(runtimeCredentials()).toEqual({ accessKeyId: "ASIA1", secretAccessKey: "secret", sessionToken: "token" });
    expect(runtimeRegion()).toBe("ap-southeast-2");
  });
});

describe("deleteQuietly", () => {
  let send: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    send = vi.spyOn(s3, "send");
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  it("deletes the key", async () => {
    send.mockResolvedValueOnce({} as never);
    await deleteQuietly("media/a");
    const cmd = send.mock.calls[0][0] as { constructor: { name: string }; input: { Key: string } };
    expect(cmd.constructor.name).toBe("DeleteObjectCommand");
    expect(cmd.input.Key).toBe("media/a");
  });

  it("a failed delete is logged by name and never thrown", async () => {
    send.mockRejectedValueOnce(named("AccessDenied") as never);
    await expect(deleteQuietly("media/a")).resolves.toBeUndefined();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("AccessDenied"));
  });
});

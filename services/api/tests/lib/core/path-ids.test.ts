import { describe, expect, it } from "vitest";
import { pathIdsError } from "../../../src/lib/core/path-ids";

describe("pathIdsError", () => {
  it("lets UUIDs, Cognito user ids and short test ids through", () => {
    expect(pathIdsError({ orgId: "d0000000-0000-4000-8000-000000000001", userId: "f9ee64a8-a0d1-7004-b521-02fae8866e9c" })).toBeNull();
    expect(pathIdsError({ eventId: "e1", tierId: "t_1" })).toBeNull();
    expect(pathIdsError(undefined)).toBeNull();
  });

  it("refuses an id longer than 64 characters with 400, naming the parameter", () => {
    const res = pathIdsError({ orgId: "o1", eventId: "a".repeat(65) });
    expect(res?.statusCode).toBe(400);
    expect(JSON.parse(String(res?.body))).toEqual({ error: "eventId: invalid" });
    expect(pathIdsError({ eventId: "a".repeat(64) })).toBeNull();
  });

  it("refuses characters a real id never has, such as # or a space", () => {
    expect(pathIdsError({ eventId: "e1#TICKET#x" })?.statusCode).toBe(400);
    expect(pathIdsError({ userId: "ana reyes" })?.statusCode).toBe(400);
    expect(pathIdsError({ roleId: "" })?.statusCode).toBe(400);
  });

  it("leaves the email of DELETE /users/{email} to its own handler", () => {
    expect(pathIdsError({ email: "ana.reyes+test@example.com" })).toBeNull();
  });
});

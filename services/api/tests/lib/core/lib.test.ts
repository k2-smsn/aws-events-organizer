import { describe, expect, it } from "vitest";
import { z } from "zod";
import { getCaller, type ApiEvent } from "../../../src/lib/core/auth";
import { parseDate } from "../../../src/lib/core/dates";
import { json } from "../../../src/lib/core/http";
import { cancellationCodes, isConditionFailed, isTransactionCanceled } from "../../../src/lib/core/db";
import {
  memberGsi1,
  memberKey,
  normalizeName,
  ORGS_PK,
  orgMetaKey,
  orgNameKey,
  roleKey,
  titleKey,
  userProfileKey,
} from "../../../src/lib/core/keys";
import { orgNameSchema } from "../../../src/lib/orgs/org-names";
import { PERMISSIONS, resolvePermissions } from "../../../src/lib/orgs/permissions";
import { parseBody } from "../../../src/lib/core/validate";

// A minimal API Gateway event carrying only the JWT claims getCaller reads.
const eventWith = (claims: Record<string, unknown>) =>
  ({ requestContext: { authorizer: { jwt: { claims } } } }) as unknown as ApiEvent;

// An error shaped like the ones the AWS SDK throws.
const awsError = (name: string, extra: object = {}) => Object.assign(new Error(name), { name }, extra);

describe("json", () => {
  it("answers JSON that no browser or proxy keeps a copy of", () => {
    expect(json(200, { ok: true })).toEqual({
      statusCode: 200,
      headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" },
      body: '{"ok":true}',
    });
  });
});

describe("parseDate", () => {
  it("treats an absent value as null", () => {
    expect(parseDate(undefined)).toBeNull();
    expect(parseDate(null)).toBeNull();
    expect(parseDate("")).toBeNull();
  });

  it("converts a valid date string to a UTC ISO string", () => {
    expect(parseDate("2026-11-01T00:00:00+08:00")).toBe("2026-10-31T16:00:00.000Z");
  });

  it("returns undefined for invalid values", () => {
    expect(parseDate("not-a-date")).toBeUndefined();
    expect(parseDate(12345)).toBeUndefined();
    expect(parseDate({})).toBeUndefined();
  });
});

describe("getCaller", () => {
  it("reads the user id and parses the groups string API Gateway sends", () => {
    const caller = getCaller(eventWith({ sub: "u1", "cognito:groups": "[student admin]" }));
    expect(caller).toEqual({ userId: "u1", groups: ["student", "admin"] });
  });

  it("accepts an array and a comma-separated string", () => {
    expect(getCaller(eventWith({ sub: "u1", "cognito:groups": ["student"] })).groups).toEqual(["student"]);
    expect(getCaller(eventWith({ sub: "u1", "cognito:groups": "student,admin" })).groups).toEqual(["student", "admin"]);
  });

  it("returns no groups when the claim is missing or empty", () => {
    expect(getCaller(eventWith({ sub: "u1" })).groups).toEqual([]);
    expect(getCaller(eventWith({ sub: "u1", "cognito:groups": "[]" })).groups).toEqual([]);
  });
});

describe("parseBody", () => {
  const schema = z.object({ name: z.string().min(2, "too short") });

  it("rejects a missing or malformed body", () => {
    expect(parseBody(undefined, schema)).toEqual({ ok: false, error: "Body must be valid JSON" });
    expect(parseBody("{nope", schema)).toEqual({ ok: false, error: "Body must be valid JSON" });
  });

  it("reports the first problem as 'path: message'", () => {
    expect(parseBody('{"name":"x"}', schema)).toEqual({ ok: false, error: "name: too short" });
  });

  it("reports a problem with no path as just the message", () => {
    const rule = z.object({}).refine(() => false, "nope");
    expect(parseBody("{}", rule)).toEqual({ ok: false, error: "nope" });
  });

  it("returns the parsed data on success", () => {
    expect(parseBody('{"name":"Art"}', schema)).toEqual({ ok: true, data: { name: "Art" } });
  });
});

describe("orgNameSchema", () => {
  it("trims and enforces 2-80 characters", () => {
    expect(orgNameSchema.parse("  Art Society ")).toBe("Art Society");
    expect(orgNameSchema.safeParse("x").success).toBe(false);
    expect(orgNameSchema.safeParse("a".repeat(81)).success).toBe(false);
  });
});

describe("keys", () => {
  it("builds item keys in the documented formats", () => {
    expect(userProfileKey("u1")).toEqual({ PK: "USER#u1", SK: "PROFILE" });
    expect(orgMetaKey("o1")).toEqual({ PK: "ORG#o1", SK: "META" });
    expect(memberKey("o1", "u1")).toEqual({ PK: "ORG#o1", SK: "MEMBER#u1" });
    expect(roleKey("o1", "r1")).toEqual({ PK: "ORG#o1", SK: "ROLE#r1" });
  });

  it("builds guard keys from the normalized name", () => {
    expect(titleKey("o1", "  Vice   President ")).toEqual({ PK: "ORG#o1", SK: "ROLETITLE#vice president" });
    expect(orgNameKey(" Art  SOCIETY")).toEqual({ PK: "ORGNAME#art society", SK: "GUARD" });
  });

  it("builds the GSI1 attributes of a membership", () => {
    expect(memberGsi1("u1", "o1")).toEqual({ GSI1PK: "USER#u1", GSI1SK: "MEMBER#o1" });
  });

  it("normalizeName lowercases, trims and collapses inner spaces", () => {
    expect(normalizeName("  Vice   President ")).toBe("vice president");
    expect(normalizeName("a\tb\nc")).toBe("a b c");
  });
});

describe("transaction error helpers", () => {
  it("recognises a cancelled transaction and a failed condition", () => {
    expect(isTransactionCanceled(awsError("TransactionCanceledException"))).toBe(true);
    expect(isTransactionCanceled(awsError("ConditionalCheckFailedException"))).toBe(false);
    expect(isTransactionCanceled("TransactionCanceledException")).toBe(false);
    expect(isConditionFailed(awsError("ConditionalCheckFailedException"))).toBe(true);
    expect(isConditionFailed(awsError("Other"))).toBe(false);
  });

  it("lists the per-item cancellation codes in order", () => {
    const err = awsError("TransactionCanceledException", {
      CancellationReasons: [{ Code: "None" }, { Code: "ConditionalCheckFailed" }],
    });
    expect(cancellationCodes(err)).toEqual(["None", "ConditionalCheckFailed"]);
    expect(cancellationCodes(awsError("TransactionCanceledException"))).toEqual([]);
  });
});

describe("resolvePermissions", () => {
  it("gives the Director every permission", () => {
    expect(resolvePermissions("director", undefined)).toEqual([...PERMISSIONS]);
  });

  it("gives a custom role only its known permissions", () => {
    expect(resolvePermissions("r1", ["dashboard.view", "delete.everything"])).toEqual(["dashboard.view"]);
  });

  it("grants nothing without a role, with a missing role item, or with garbage stored", () => {
    expect(resolvePermissions(null, undefined)).toEqual([]);
    expect(resolvePermissions("gone", undefined)).toEqual([]);
    expect(resolvePermissions("r1", "members.review")).toEqual([]);
  });
});

describe("ORGS_PK", () => {
  it("is the GSI2 partition the org list reads", () => {
    expect(ORGS_PK).toBe("ORGS");
  });
});
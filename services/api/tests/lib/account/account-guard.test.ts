import { describe, expect, it } from "vitest";
import { ACCOUNT_DELETED, isDeletedProfile, notDeletedCheck } from "../../../src/lib/account/account-guard";

describe("notDeletedCheck", () => {
  it("is a ConditionCheck on the user's profile that fails once it carries deletedAt", () => {
    const item = notDeletedCheck("ana");
    expect(item.ConditionCheck).toMatchObject({
      Key: { PK: "USER#ana", SK: "PROFILE" },
      ConditionExpression: "attribute_not_exists(#deletedAt)",
      ExpressionAttributeNames: { "#deletedAt": "deletedAt" },
    });
    // No values: the condition needs none (an unused value is a ValidationException).
    expect(item.ConditionCheck).not.toHaveProperty("ExpressionAttributeValues");
  });
});

describe("isDeletedProfile", () => {
  it("is true only for a tombstone", () => {
    expect(isDeletedProfile({ name: "Deleted user", deletedAt: "2030-01-01T00:00:00.000Z" })).toBe(true);
    expect(isDeletedProfile({ name: "Ana", email: "ana@example.com" })).toBe(false);
    expect(isDeletedProfile(undefined)).toBe(false);
  });

  it("the answer's wording", () => {
    expect(ACCOUNT_DELETED).toBe("This account was deleted");
  });
});

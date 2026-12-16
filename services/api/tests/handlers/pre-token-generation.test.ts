import { describe, expect, it } from "vitest";
import type { PreTokenGenerationV2TriggerEvent } from "aws-lambda";
import { handler } from "../../src/handlers/pre-token-generation";

const eventOf = () =>
  ({
    version: "2",
    triggerSource: "TokenGeneration_Authentication",
    userName: "dan-sub",
    request: { userAttributes: {}, groupConfiguration: { groupsToOverride: ["student"] }, scopes: ["aws.cognito.signin.user.admin"] },
    response: { claimsAndScopeOverrideDetails: null },
  }) as unknown as PreTokenGenerationV2TriggerEvent;

describe("pre-token-generation", () => {
  it("removes the self-service scope from the access token and changes nothing else", async () => {
    const event = eventOf();
    const out = await handler(event);
    expect(out.response.claimsAndScopeOverrideDetails).toEqual({
      accessTokenGeneration: { scopesToSuppress: ["aws.cognito.signin.user.admin"] },
    });
    expect(out.request).toEqual(eventOf().request);
    expect(out.userName).toBe("dan-sub");
  });

  it("does the same on a token refresh", async () => {
    const event = { ...eventOf(), triggerSource: "TokenGeneration_RefreshTokens" } as PreTokenGenerationV2TriggerEvent;
    const out = await handler(event);
    expect(out.response.claimsAndScopeOverrideDetails?.accessTokenGeneration?.scopesToSuppress).toEqual(["aws.cognito.signin.user.admin"]);
  });
});

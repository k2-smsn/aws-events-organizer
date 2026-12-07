import type { SNSEvent } from "aws-lambda";
import { beforeEach, describe, expect, it, vi } from "vitest";

const switchOff = vi.hoisted(() => vi.fn());
const checkFlood = vi.hoisted(() => vi.fn());
vi.mock("../../src/lib/ops/cost-switch", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/lib/ops/cost-switch")>()),
  switchOff,
  checkFlood,
}));
import { handler } from "../../src/handlers/cost-switch";

const budgetEvent = (): SNSEvent =>
  ({
    Records: [{ Sns: { TopicArn: "arn:aws:sns:ap-southeast-2:1:org-events-budget-alerts-dev", Subject: "AWS Budgets", Message: "AWS Budget Notification" } }],
  }) as unknown as SNSEvent;

beforeEach(() => {
  switchOff.mockReset().mockResolvedValue({});
  checkFlood.mockReset().mockResolvedValue({});
  process.env.API_ID = "a1";
  process.env.STAGE_NAME = "$default";
  process.env.DISTRIBUTION_IDS = "E1,E2";
  process.env.FLOOD_BYTES_PER_MINUTE = "500000000";
  process.env.NOTICE_TOPIC_ARN = "arn:aws:sns:ap-southeast-2:1:org-events-cost-notices-dev";
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("cost-switch handler", () => {
  it("a budget alert (SNS) switches off at once, with the targets from the environment", async () => {
    await handler(budgetEvent());
    expect(switchOff).toHaveBeenCalledTimes(1);
    expect(switchOff.mock.calls[0][1]).toEqual({ apiId: "a1", stageName: "$default", distributionIds: ["E1", "E2"] });
    expect(checkFlood).not.toHaveBeenCalled();
  });

  it("the schedule's call runs the flood check with the limit and the notice topic", async () => {
    await handler({});
    expect(switchOff).not.toHaveBeenCalled();
    expect(checkFlood).toHaveBeenCalledTimes(1);
    expect(checkFlood.mock.calls[0][1]).toEqual({
      apiId: "a1",
      stageName: "$default",
      distributionIds: ["E1", "E2"],
      bytesPerMinute: 500000000,
      noticeTopicArn: "arn:aws:sns:ap-southeast-2:1:org-events-cost-notices-dev",
    });
  });

  it("lets a failure through, so the asynchronous invoke is retried", async () => {
    switchOff.mockReset().mockRejectedValueOnce(new Error("cost switch: some parts could not be switched off"));
    await expect(handler(budgetEvent())).rejects.toThrow();
  });
});

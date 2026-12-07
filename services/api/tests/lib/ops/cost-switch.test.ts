import { UpdateStageCommand } from "@aws-sdk/client-apigatewayv2";
import { GetDistributionConfigCommand, UpdateDistributionCommand } from "@aws-sdk/client-cloudfront";
import { GetMetricStatisticsCommand } from "@aws-sdk/client-cloudwatch";
import { PublishCommand } from "@aws-sdk/client-sns";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  bytesQueryInput,
  checkFlood,
  disableDistribution,
  FLOOD_WINDOW_MS,
  floodNotice,
  floodSettingsFromEnv,
  maxMinuteBytes,
  stageOffInput,
  switchOff,
  switchTargetsFromEnv,
} from "../../../src/lib/ops/cost-switch";

const named = (name: string) => Object.assign(new Error(name), { name });

// A fake CloudFront: each distribution id answers its own config (Enabled true or false) with an ETag.
const fakeCloudFront = (enabled: Record<string, boolean>) => ({
  send: vi.fn(async (cmd: object) => {
    if (cmd instanceof GetDistributionConfigCommand) {
      const id = cmd.input.Id as string;
      if (!(id in enabled)) throw named("NoSuchDistribution");
      return { ETag: `etag-${id}`, DistributionConfig: { CallerReference: `ref-${id}`, Comment: "kept", Enabled: enabled[id] } };
    }
    return {};
  }),
});

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
});

describe("switchTargetsFromEnv", () => {
  it("splits the distribution list and drops empty parts", () => {
    expect(switchTargetsFromEnv({ API_ID: "a1", STAGE_NAME: "$default", DISTRIBUTION_IDS: "E1,E2," })).toEqual({
      apiId: "a1",
      stageName: "$default",
      distributionIds: ["E1", "E2"],
    });
    expect(switchTargetsFromEnv({ API_ID: "a1", STAGE_NAME: "$default" }).distributionIds).toEqual([]);
  });
});

describe("stageOffInput", () => {
  it("sets rate and burst to 0 on the stage's default route settings", () => {
    expect(stageOffInput("a1", "$default")).toEqual({
      ApiId: "a1",
      StageName: "$default",
      DefaultRouteSettings: { ThrottlingRateLimit: 0, ThrottlingBurstLimit: 0 },
    });
  });
});

describe("disableDistribution", () => {
  it("writes the WHOLE config back with Enabled false and the ETag it read", async () => {
    const cf = fakeCloudFront({ E1: true });
    expect(await disableDistribution(cf, "E1")).toBe("disabled");
    const update = cf.send.mock.calls[1][0] as UpdateDistributionCommand;
    expect(update).toBeInstanceOf(UpdateDistributionCommand);
    expect(update.input).toEqual({
      Id: "E1",
      IfMatch: "etag-E1",
      DistributionConfig: { CallerReference: "ref-E1", Comment: "kept", Enabled: false },
    });
  });
  it("writes nothing when the distribution is already off", async () => {
    const cf = fakeCloudFront({ E1: false });
    expect(await disableDistribution(cf, "E1")).toBe("already off");
    expect(cf.send).toHaveBeenCalledTimes(1);
  });
  it("fails when CloudFront answers no config", async () => {
    const cf = { send: vi.fn().mockResolvedValueOnce({ ETag: "x" }) };
    await expect(disableDistribution(cf, "E1")).rejects.toThrow("no config");
  });
});

describe("switchOff", () => {
  const targets = { apiId: "a1", stageName: "$default", distributionIds: ["E1", "E2"] };

  it("throttles the stage and disables both distributions", async () => {
    const api = { send: vi.fn().mockResolvedValueOnce({}) };
    const cloudfront = fakeCloudFront({ E1: true, E2: true });
    expect(await switchOff({ api, cloudfront }, targets)).toEqual({ api: "throttled to 0", E1: "disabled", E2: "disabled" });
    expect(api.send.mock.calls[0][0]).toBeInstanceOf(UpdateStageCommand);
    expect((api.send.mock.calls[0][0] as UpdateStageCommand).input).toEqual(stageOffInput("a1", "$default"));
    expect(cloudfront.send.mock.calls.filter(([c]) => c instanceof UpdateDistributionCommand)).toHaveLength(2);
  });

  it("a second run finds everything off and only sets the throttle again (idempotent)", async () => {
    const api = { send: vi.fn().mockResolvedValueOnce({}) };
    const cloudfront = fakeCloudFront({ E1: false, E2: false });
    expect(await switchOff({ api, cloudfront }, targets)).toEqual({ api: "throttled to 0", E1: "already off", E2: "already off" });
    expect(cloudfront.send.mock.calls.some(([c]) => c instanceof UpdateDistributionCommand)).toBe(false);
  });

  it("still tries every part when one fails, then throws so the invoke is retried", async () => {
    const api = { send: vi.fn().mockRejectedValueOnce(named("AccessDeniedException")) };
    const cloudfront = fakeCloudFront({ E2: true }); // E1 unknown: its read fails
    await expect(switchOff({ api, cloudfront }, targets)).rejects.toThrow("some parts could not be switched off");
    expect(cloudfront.send.mock.calls.filter(([c]) => c instanceof UpdateDistributionCommand)).toHaveLength(1);
    const logged = JSON.parse((console.log as unknown as ReturnType<typeof vi.fn>).mock.calls.at(-1)![0] as string);
    expect(logged.results).toEqual({ api: "failed: AccessDeniedException", E1: "failed: NoSuchDistribution", E2: "disabled" });
  });

  it("a stale ETag (someone changed the distribution in between) is a failure, retried later", async () => {
    const api = { send: vi.fn().mockResolvedValueOnce({}) };
    const cloudfront = {
      send: vi
        .fn()
        .mockResolvedValueOnce({ ETag: "old", DistributionConfig: { Enabled: true } })
        .mockRejectedValueOnce(named("PreconditionFailed")),
    };
    await expect(switchOff({ api, cloudfront }, { ...targets, distributionIds: ["E1"] })).rejects.toThrow();
  });
});

// A fake CloudWatch: each distribution id answers its one-minute sums (bytes) as data points.
const fakeCloudWatch = (sums: Record<string, number[]>) => ({
  send: vi.fn(async (cmd: object) => {
    const input = (cmd as GetMetricStatisticsCommand).input;
    const id = input.Dimensions?.find((d) => d.Name === "DistributionId")?.Value as string;
    return { Datapoints: (sums[id] ?? []).map((Sum) => ({ Sum })) };
  }),
});

describe("the flood check", () => {
  const now = new Date("2026-12-06T08:30:00.000Z");
  const settings = {
    apiId: "a1",
    stageName: "$default",
    distributionIds: ["E1", "E2"],
    bytesPerMinute: 500_000_000,
    noticeTopicArn: "arn:aws:sns:ap-southeast-2:1:org-events-cost-notices-dev",
  };
  const clients = (sums: Record<string, number[]>, enabled: Record<string, boolean>) => ({
    api: { send: vi.fn().mockResolvedValue({}) },
    cloudfront: fakeCloudFront(enabled),
    cloudwatch: fakeCloudWatch(sums),
    sns: { send: vi.fn().mockResolvedValue({}) },
  });

  it("reads the settings from the environment", () => {
    expect(
      floodSettingsFromEnv({ API_ID: "a1", STAGE_NAME: "$default", DISTRIBUTION_IDS: "E1,E2", FLOOD_BYTES_PER_MINUTE: "500000000", NOTICE_TOPIC_ARN: "arn:t" }),
    ).toEqual({ ...settings, noticeTopicArn: "arn:t" });
  });

  it("asks for the 1-minute sums of BytesDownloaded over the last 4 minutes (Region Global)", () => {
    expect(bytesQueryInput("E1", now)).toEqual({
      Namespace: "AWS/CloudFront",
      MetricName: "BytesDownloaded",
      Dimensions: [
        { Name: "DistributionId", Value: "E1" },
        { Name: "Region", Value: "Global" },
      ],
      StartTime: new Date(now.getTime() - FLOOD_WINDOW_MS),
      EndTime: now,
      Period: 60,
      Statistics: ["Sum"],
    });
    expect(FLOOD_WINDOW_MS).toBe(240_000);
  });

  it("takes the biggest minute, and 0 when there was no traffic (no data points)", () => {
    expect(maxMinuteBytes({ Datapoints: [{ Sum: 3 }, { Sum: 9 }, { Sum: 4 }], $metadata: {} })).toBe(9);
    expect(maxMinuteBytes({ Datapoints: [], $metadata: {} })).toBe(0);
    expect(maxMinuteBytes({ $metadata: {} })).toBe(0);
  });

  it("normal traffic: reads both distributions, switches nothing, emails nothing", async () => {
    const c = clients({ E1: [2_000_000, 3_000_000], E2: [] }, { E1: true, E2: true });
    expect(await checkFlood(c, settings, now)).toEqual({ E1: 3_000_000, E2: 0 });
    expect(c.cloudwatch.send).toHaveBeenCalledTimes(2);
    expect(c.api.send).not.toHaveBeenCalled();
    expect(c.cloudfront.send).not.toHaveBeenCalled();
    expect(c.sns.send).not.toHaveBeenCalled();
  });

  it("exactly the limit is not a flood; one byte more is", async () => {
    const atLimit = clients({ E1: [500_000_000] }, { E1: true, E2: true });
    await checkFlood(atLimit, settings, now);
    expect(atLimit.api.send).not.toHaveBeenCalled();
    const over = clients({ E1: [500_000_001] }, { E1: true, E2: true });
    await checkFlood(over, settings, now);
    expect(over.api.send).toHaveBeenCalledTimes(1);
  });

  it("a flood on ONE distribution switches everything off and emails the owner once", async () => {
    const c = clients({ E1: [1_000_000], E2: [6_000_000_000] }, { E1: true, E2: true });
    await checkFlood(c, settings, now);
    expect((c.api.send.mock.calls[0][0] as UpdateStageCommand).input).toEqual(stageOffInput("a1", "$default"));
    expect(c.cloudfront.send.mock.calls.filter(([cmd]) => cmd instanceof UpdateDistributionCommand)).toHaveLength(2);
    expect(c.sns.send).toHaveBeenCalledTimes(1);
    const publish = c.sns.send.mock.calls[0][0] as PublishCommand;
    expect(publish).toBeInstanceOf(PublishCommand);
    expect(publish.input.TopicArn).toBe(settings.noticeTopicArn);
    expect(publish.input.Message).toContain("E2: up to 6000 MB");
  });

  it("the next runs of the same flood find everything off: no second email", async () => {
    const c = clients({ E2: [6_000_000_000] }, { E1: false, E2: false });
    await checkFlood(c, settings, now);
    expect(c.sns.send).not.toHaveBeenCalled();
  });

  it("a failed switch is thrown before any email (the next run tries again)", async () => {
    const c = clients({ E2: [6_000_000_000] }, { E2: true }); // E1 cannot be read
    await expect(checkFlood(c, settings, now)).rejects.toThrow("some parts could not be switched off");
    expect(c.sns.send).not.toHaveBeenCalled();
  });

  it("a failed metric read is thrown (nothing is switched on a guess)", async () => {
    const c = clients({}, { E1: true, E2: true });
    c.cloudwatch.send = vi.fn().mockRejectedValueOnce(named("AccessDenied"));
    await expect(checkFlood(c, settings, now)).rejects.toThrow("AccessDenied");
    expect(c.api.send).not.toHaveBeenCalled();
  });

  it("the email names the limit, each distribution and how to turn the demo back on", () => {
    expect(floodNotice({ E1: 1_200_000, E2: 6_000_000_000 }, 500_000_000)).toBe(
      [
        "The cost switch turned the demo off: CloudFront sent more than 500 MB in one minute.",
        "Distribution E1: up to 1 MB in one minute.",
        "Distribution E2: up to 6000 MB in one minute.",
        "The API is throttled to 0 and both CloudFront distributions are disabled. Turn it back on with terraform apply in infra/envs/dev.",
      ].join("\n"),
    );
  });
});

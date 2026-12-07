import { UpdateStageCommand } from "@aws-sdk/client-apigatewayv2";
import { GetDistributionConfigCommand, UpdateDistributionCommand, type GetDistributionConfigCommandOutput } from "@aws-sdk/client-cloudfront";
import { GetMetricStatisticsCommand, type GetMetricStatisticsCommandOutput } from "@aws-sdk/client-cloudwatch";
import { PublishCommand } from "@aws-sdk/client-sns";

// The automatic cost switch. When a CloudFront flood or the cost budget is found, the demo turns ITSELF off. The API stage
// gets a throttle of 0 requests a second, so every call answers 429, and both CloudFront distributions, the web app and the
// media images, are disabled. `terraform apply` turns everything back on, because the switch is deliberate drift.

// Anything with a `send` method: the real SDK clients in the Lambda, a fake in tests. (Method syntax on purpose: it lets
// the SDK's narrower command type fit.)
type Sender = { send(command: object): Promise<unknown> };
export type SwitchClients = { api: Sender; cloudfront: Sender };
export type SwitchTargets = { apiId: string; stageName: string; distributionIds: string[] };
export type FloodClients = SwitchClients & { cloudwatch: Sender; sns: Sender };
export type FloodSettings = SwitchTargets & { bytesPerMinute: number; noticeTopicArn: string };

// Reads the environment Terraform sets on the switch Lambda. DISTRIBUTION_IDS is a comma-separated list.
export const switchTargetsFromEnv = (env: NodeJS.ProcessEnv): SwitchTargets => ({
  apiId: env.API_ID as string,
  stageName: env.STAGE_NAME as string,
  distributionIds: (env.DISTRIBUTION_IDS ?? "").split(",").filter((id) => id !== ""),
});

// The flood check's settings: the switch targets, the limit, and the topic that sends the notice email.
export const floodSettingsFromEnv = (env: NodeJS.ProcessEnv): FloodSettings => ({
  ...switchTargetsFromEnv(env),
  bytesPerMinute: Number(env.FLOOD_BYTES_PER_MINUTE),
  noticeTopicArn: env.NOTICE_TOPIC_ARN as string,
});

// How far back the flood check looks. CloudFront's 1-minute data points arrive 1-2 minutes late, so 4 minutes always holds
// the newest ones; a flood minute stays in view for a few runs (the switch is idempotent, the email is sent once).
export const FLOOD_WINDOW_MS = 4 * 60 * 1000;

// One distribution's bytes sent per minute over the window. CloudFront's metrics are only in us-east-1, with the Region
// always Global, so the client must be made for us-east-1. GetMetricStatistics counts toward CloudWatch's free API requests.
export const bytesQueryInput = (distributionId: string, now: Date) => ({
  Namespace: "AWS/CloudFront",
  MetricName: "BytesDownloaded",
  Dimensions: [
    { Name: "DistributionId", Value: distributionId },
    { Name: "Region", Value: "Global" },
  ],
  StartTime: new Date(now.getTime() - FLOOD_WINDOW_MS),
  EndTime: now,
  Period: 60,
  Statistics: ["Sum" as const],
});

// The biggest one-minute sum in a metric answer (0 when there was no traffic: no data points at all).
export const maxMinuteBytes = (answer: GetMetricStatisticsCommandOutput): number =>
  Math.max(0, ...(answer.Datapoints ?? []).map((d) => d.Sum ?? 0));

// Runs every minute from EventBridge Scheduler. Reads both distributions' traffic. If any one minute sent more than the
// limit, it switches everything off, and when this run actually disabled a distribution, the first run of a flood, it sends
// the notice email through the topic. Example: a downloader at 100 MB a second sends about 6 GB in a minute, and the next run
// or two switch off.
export const checkFlood = async (clients: FloodClients, settings: FloodSettings, now: Date): Promise<Record<string, number>> => {
  const bytes: Record<string, number> = {};
  for (const id of settings.distributionIds) {
    bytes[id] = maxMinuteBytes((await clients.cloudwatch.send(new GetMetricStatisticsCommand(bytesQueryInput(id, now)))) as GetMetricStatisticsCommandOutput);
  }
  const flooded = Object.keys(bytes).filter((id) => bytes[id] > settings.bytesPerMinute);
  if (flooded.length === 0) return bytes;

  console.log(JSON.stringify({ msg: "cloudfront flood", bytes, limit: settings.bytesPerMinute }));
  const results = await switchOff(clients, settings);
  if (Object.values(results).includes("disabled")) {
    await clients.sns.send(
      new PublishCommand({
        TopicArn: settings.noticeTopicArn,
        Subject: "org-events demo switched OFF (CloudFront flood)",
        Message: floodNotice(bytes, settings.bytesPerMinute),
      }),
    );
  }
  return bytes;
};

// The notice email: which distribution sent how much, and how to turn the demo back on.
export const floodNotice = (bytes: Record<string, number>, limit: number): string =>
  [
    `The cost switch turned the demo off: CloudFront sent more than ${Math.round(limit / 1e6)} MB in one minute.`,
    ...Object.entries(bytes).map(([id, b]) => `Distribution ${id}: up to ${Math.round(b / 1e6)} MB in one minute.`),
    "The API is throttled to 0 and both CloudFront distributions are disabled. Turn it back on with terraform apply in infra/envs/dev.",
  ].join("\n");

// The stage update: rate 0 and burst 0, so the token bucket never holds a token and every request is refused.
export const stageOffInput = (apiId: string, stageName: string) => ({
  ApiId: apiId,
  StageName: stageName,
  DefaultRouteSettings: { ThrottlingRateLimit: 0, ThrottlingBurstLimit: 0 },
});

// Disables one distribution. UpdateDistribution needs the WHOLE config back with the ETag it was read with (IfMatch),
// so it is read first. Answers "already off" when it was disabled before: nothing is written.
export const disableDistribution = async (cloudfront: Sender, id: string): Promise<"disabled" | "already off"> => {
  const answer = (await cloudfront.send(new GetDistributionConfigCommand({ Id: id }))) as GetDistributionConfigCommandOutput;
  const config = answer.DistributionConfig;
  if (!config) throw new Error(`no config for distribution ${id}`);
  if (config.Enabled === false) return "already off";
  await cloudfront.send(
    new UpdateDistributionCommand({ Id: id, IfMatch: answer.ETag, DistributionConfig: { ...config, Enabled: false } }),
  );
  return "disabled";
};

// Switches everything off. Every part is tried even if an earlier one failed; then a failure is thrown, so the
// asynchronous invoke is retried (setting a throttle of 0 again or finding a distribution already off is harmless).
export const switchOff = async (clients: SwitchClients, targets: SwitchTargets): Promise<Record<string, string>> => {
  const results: Record<string, string> = {};
  let failed = false;
  try {
    await clients.api.send(new UpdateStageCommand(stageOffInput(targets.apiId, targets.stageName)));
    results.api = "throttled to 0";
  } catch (err) {
    failed = true;
    results.api = `failed: ${(err as Error).name}`;
  }
  for (const id of targets.distributionIds) {
    try {
      results[id] = await disableDistribution(clients.cloudfront, id);
    } catch (err) {
      failed = true;
      results[id] = `failed: ${(err as Error).name}`;
    }
  }
  console.log(JSON.stringify({ msg: "cost switch", results }));
  if (failed) throw new Error("cost switch: some parts could not be switched off");
  return results;
};

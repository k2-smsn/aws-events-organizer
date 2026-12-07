import { ApiGatewayV2Client } from "@aws-sdk/client-apigatewayv2";
import { CloudFrontClient } from "@aws-sdk/client-cloudfront";
import { CloudWatchClient } from "@aws-sdk/client-cloudwatch";
import { SNSClient } from "@aws-sdk/client-sns";
import type { SNSEvent } from "aws-lambda";
import { checkFlood, floodSettingsFromEnv, switchOff, switchTargetsFromEnv } from "../lib/ops/cost-switch";

// Created once per Lambda container. CloudFront is a global service whose API is signed for us-east-1, and its metrics live
// ONLY in us-east-1. The API stage and the notice topic are in this Lambda's own region.
const api = new ApiGatewayV2Client({});
const cloudfront = new CloudFrontClient({ region: "us-east-1" });
const cloudwatch = new CloudWatchClient({ region: "us-east-1" });
const sns = new SNSClient({});

// No API route and no table access. Two callers, see lib/ops/cost-switch.ts:
// The monthly cost budget's SNS topic sends an SNS event with Records, which always switches the demo off.
// EventBridge Scheduler calls every minute with anything else, which runs the CloudFront flood check.
export const handler = async (event: Partial<SNSEvent>) => {
  if (Array.isArray(event.Records)) {
    // Only the subject and topic are logged (a budget alert, never anything secret).
    for (const r of event.Records) console.log(JSON.stringify({ msg: "cost alert", topic: r.Sns.TopicArn, subject: r.Sns.Subject }));
    await switchOff({ api, cloudfront }, switchTargetsFromEnv(process.env));
    return;
  }
  await checkFlood({ api, cloudfront, cloudwatch, sns }, floodSettingsFromEnv(process.env), new Date());
};

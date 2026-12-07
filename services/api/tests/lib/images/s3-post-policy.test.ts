import { describe, expect, it } from "vitest";
import { amzDate, presignedPost, signingKey, signPolicy } from "../../../src/lib/images/s3-post-policy";

// AWS's published example for a browser POST upload signed with Signature Version 4:
// https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-post-example.html
// The base64 policy is copied exactly from that page (its JSON has CRLF line ends, so it must not be re-encoded here).
const AWS_SECRET = "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY";
const AWS_POLICY =
  "eyAiZXhwaXJhdGlvbiI6ICIyMDE1LTEyLTMwVDEyOjAwOjAwLjAwMFoiLA0KICAiY29uZGl0aW9ucyI6IFsNCiAgICB7ImJ1Y2tldCI6ICJzaWd2NGV4YW1wbGVidWNrZXQifSwNCiAgICBbInN0YXJ0cy13aXRoIiwgIiRrZXkiLCAidXNlci91c2VyMS8iXSwNCiAgICB7ImFjbCI6ICJwdWJsaWMtcmVhZCJ9LA0KICAgIHsic3VjY2Vzc19hY3Rpb25fcmVkaXJlY3QiOiAiaHR0cDovL3NpZ3Y0ZXhhbXBsZWJ1Y2tldC5zMy5hbWF6b25hd3MuY29tL3N1Y2Nlc3NmdWxfdXBsb2FkLmh0bWwifSwNCiAgICBbInN0YXJ0cy13aXRoIiwgIiRDb250ZW50LVR5cGUiLCAiaW1hZ2UvIl0sDQogICAgeyJ4LWFtei1tZXRhLXV1aWQiOiAiMTQzNjUxMjM2NTEyNzQifSwNCiAgICB7IngtYW16LXNlcnZlci1zaWRlLWVuY3J5cHRpb24iOiAiQUVTMjU2In0sDQogICAgWyJzdGFydHMtd2l0aCIsICIkeC1hbXotbWV0YS10YWciLCAiIl0sDQoNCiAgICB7IngtYW16LWNyZWRlbnRpYWwiOiAiQUtJQUlPU0ZPRE5ON0VYQU1QTEUvMjAxNTEyMjkvdXMtZWFzdC0xL3MzL2F3czRfcmVxdWVzdCJ9LA0KICAgIHsieC1hbXotYWxnb3JpdGhtIjogIkFXUzQtSE1BQy1TSEEyNTYifSwNCiAgICB7IngtYW16LWRhdGUiOiAiMjAxNTEyMjlUMDAwMDAwWiIgfQ0KICBdDQp9";
const AWS_SIGNATURE = "8afdbf4008c03f22c2cd3cdb72e4afbb1f6a588f3255ac628749a66d7f09699e";

const NOW = new Date("2026-12-05T04:37:09.123Z");
const BASE = {
  bucket: "org-events-media-dev-111122223333",
  region: "ap-southeast-2",
  key: "incoming/5b1f8f0e-1111-4222-8333-444455556666",
  contentType: "image/png",
  maxBytes: 2_097_152,
  metadata: { target: "org/o1/logo" },
  credentials: { accessKeyId: "ASIAEXAMPLE", secretAccessKey: AWS_SECRET, sessionToken: "token+/=abc" },
  now: NOW,
  expiresInSeconds: 300,
};
const policyOf = (fields: Record<string, string>) =>
  JSON.parse(Buffer.from(fields.policy, "base64").toString("utf8")) as { expiration: string; conditions: unknown[] };

describe("signPolicy against AWS's published example", () => {
  it("gives the documented signature", () => {
    expect(signPolicy(AWS_POLICY, AWS_SECRET, "20151229", "us-east-1")).toBe(AWS_SIGNATURE);
  });

  it("the copied policy is the documented one (CRLF JSON, the documented credential and date)", () => {
    const text = Buffer.from(AWS_POLICY, "base64").toString("utf8");
    expect(text).toContain("\r\n");
    expect(text).toContain('{"x-amz-credential": "AKIAIOSFODNN7EXAMPLE/20151229/us-east-1/s3/aws4_request"}');
    expect(text).toContain('{"x-amz-date": "20151229T000000Z" }');
  });

  it("any change to the secret, day, region or policy changes the signature", () => {
    expect(signPolicy(AWS_POLICY, AWS_SECRET.replace("w", "W"), "20151229", "us-east-1")).not.toBe(AWS_SIGNATURE);
    expect(signPolicy(AWS_POLICY, AWS_SECRET, "20151230", "us-east-1")).not.toBe(AWS_SIGNATURE);
    expect(signPolicy(AWS_POLICY, AWS_SECRET, "20151229", "us-west-2")).not.toBe(AWS_SIGNATURE);
    expect(signPolicy(AWS_POLICY.slice(0, -1), AWS_SECRET, "20151229", "us-east-1")).not.toBe(AWS_SIGNATURE);
  });

  it("the signing key is 32 bytes and depends on the day", () => {
    expect(signingKey(AWS_SECRET, "20151229", "us-east-1")).toHaveLength(32);
    expect(signingKey(AWS_SECRET, "20151229", "us-east-1").equals(signingKey(AWS_SECRET, "20151230", "us-east-1"))).toBe(false);
  });
});

describe("amzDate", () => {
  it("drops separators and milliseconds", () => {
    expect(amzDate(NOW)).toBe("20261205T043709Z");
  });
});

describe("presignedPost", () => {
  it("posts to the bucket's regional address", () => {
    expect(presignedPost(BASE).url).toBe("https://org-events-media-dev-111122223333.s3.ap-southeast-2.amazonaws.com/");
  });

  it("sends the exact key, type, tag, credential fields and session token", () => {
    const { fields } = presignedPost(BASE);
    expect(fields).toMatchObject({
      key: BASE.key,
      "Content-Type": "image/png",
      "x-amz-meta-target": "org/o1/logo",
      "x-amz-algorithm": "AWS4-HMAC-SHA256",
      "x-amz-credential": "ASIAEXAMPLE/20261205/ap-southeast-2/s3/aws4_request",
      "x-amz-date": "20261205T043709Z",
      "x-amz-security-token": "token+/=abc",
    });
  });

  it("the policy expires 5 minutes after now and limits bucket, size and every field exactly", () => {
    const { fields, expiresAt } = presignedPost(BASE);
    const policy = policyOf(fields);
    expect(policy.expiration).toBe("2026-12-05T04:42:09.123Z");
    expect(expiresAt).toBe(policy.expiration);
    expect(policy.conditions).toEqual([
      { bucket: BASE.bucket },
      ["content-length-range", 1, 2_097_152],
      { key: BASE.key },
      { "Content-Type": "image/png" },
      { "x-amz-meta-target": "org/o1/logo" },
      { "x-amz-algorithm": "AWS4-HMAC-SHA256" },
      { "x-amz-credential": "ASIAEXAMPLE/20261205/ap-southeast-2/s3/aws4_request" },
      { "x-amz-date": "20261205T043709Z" },
      { "x-amz-security-token": "token+/=abc" },
    ]);
  });

  it("every form field except policy and signature has a condition (S3 refuses the form otherwise)", () => {
    const { fields } = presignedPost(BASE);
    const named = new Set(policyOf(fields).conditions.filter((c) => !Array.isArray(c)).flatMap((c) => Object.keys(c as object)));
    for (const name of Object.keys(fields).filter((n) => n !== "policy" && n !== "x-amz-signature")) expect(named.has(name), name).toBe(true);
  });

  it("the signature is the signature of the sent policy with the day of x-amz-date", () => {
    const { fields } = presignedPost(BASE);
    expect(fields["x-amz-signature"]).toBe(signPolicy(fields.policy, AWS_SECRET, "20261205", "ap-southeast-2"));
    expect(fields["x-amz-signature"]).toMatch(/^[0-9a-f]{64}$/);
  });

  it("without a session token (long-term keys) there is no token field or condition", () => {
    const { fields } = presignedPost({ ...BASE, credentials: { accessKeyId: "AKIA", secretAccessKey: AWS_SECRET } });
    expect(fields["x-amz-security-token"]).toBeUndefined();
    expect(JSON.stringify(policyOf(fields))).not.toContain("x-amz-security-token");
  });

  it("without metadata there is no x-amz-meta field", () => {
    const { fields } = presignedPost({ ...BASE, metadata: undefined });
    expect(Object.keys(fields).some((n) => n.startsWith("x-amz-meta-"))).toBe(false);
  });
});

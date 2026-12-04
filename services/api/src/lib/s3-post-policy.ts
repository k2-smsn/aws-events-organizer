import { createHmac } from "node:crypto";

// A browser upload straight to S3 ("POST Object"), signed by hand with AWS Signature Version 4: no extra package.
// What happens, in order:
//   1. We write a POLICY: a small JSON document listing what the upload must look like (the exact key, the exact content
//      type, a size range, an expiry time, and the credential fields).
//   2. We base64-encode it. That base64 text is the "string to sign".
//   3. We derive a SIGNING KEY from the secret access key with a chain of HMACs: date, then region, then "s3", then
//      "aws4_request". The key is valid for that one day, region and service only.
//   4. signature = hex(HMAC-SHA256(signing key, base64 policy)).
// The browser sends the fields, the base64 policy and the signature as a multipart form, with the file LAST. S3 recomputes
// the signature with the same secret; it stores the file only if the signatures match and every condition holds.
// Spec and the test vector used in tests/s3-post-policy.test.ts:
// https://docs.aws.amazon.com/AmazonS3/latest/developerguide/sigv4-post-example.html

export type Credentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

const hmac = (key: string | Buffer, data: string): Buffer => createHmac("sha256", key).update(data, "utf8").digest();

// date: YYYYMMDD (the day of x-amz-date). service is always "s3" here.
export const signingKey = (secretAccessKey: string, date: string, region: string): Buffer =>
  hmac(hmac(hmac(hmac(`AWS4${secretAccessKey}`, date), region), "s3"), "aws4_request");

// The signature of a base64 policy, as lowercase hex.
export const signPolicy = (base64Policy: string, secretAccessKey: string, date: string, region: string): string =>
  createHmac("sha256", signingKey(secretAccessKey, date, region)).update(base64Policy, "utf8").digest("hex");

// 2026-12-05T04:37:09.123Z -> 20261205T043709Z (the format S3 wants in x-amz-date)
export const amzDate = (d: Date): string => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

export type PresignedPostInput = {
  bucket: string;
  region: string;
  key: string; // the exact object key the file must be stored under
  contentType: string; // the exact Content-Type the form must send
  maxBytes: number; // content-length-range is 1..maxBytes
  metadata?: Record<string, string>; // sent as x-amz-meta-<name> fields, each matched exactly
  credentials: Credentials;
  now: Date;
  expiresInSeconds: number;
};

export type PresignedPost = { url: string; fields: Record<string, string>; expiresAt: string };

// Builds the form for ONE upload. Every field the form sends (except policy, x-amz-signature and the file) must have a
// condition in the policy, so each field below is also an exact-match condition. Temporary credentials (a Lambda's role)
// come with a session token: it is sent as the field x-amz-security-token and is in the policy too.
export const presignedPost = (input: PresignedPostInput): PresignedPost => {
  const { accessKeyId, secretAccessKey, sessionToken } = input.credentials;
  const xAmzDate = amzDate(input.now);
  const date = xAmzDate.slice(0, 8);
  const expiresAt = new Date(input.now.getTime() + input.expiresInSeconds * 1000).toISOString();

  const fields: Record<string, string> = {
    key: input.key,
    "Content-Type": input.contentType,
    ...Object.fromEntries(Object.entries(input.metadata ?? {}).map(([name, value]) => [`x-amz-meta-${name}`, value])),
    "x-amz-algorithm": "AWS4-HMAC-SHA256",
    "x-amz-credential": `${accessKeyId}/${date}/${input.region}/s3/aws4_request`,
    "x-amz-date": xAmzDate,
    ...(sessionToken ? { "x-amz-security-token": sessionToken } : {}),
  };

  const policy = {
    expiration: expiresAt,
    conditions: [
      { bucket: input.bucket },
      ["content-length-range", 1, input.maxBytes],
      ...Object.entries(fields).map(([name, value]) => ({ [name]: value })),
    ],
  };
  const base64Policy = Buffer.from(JSON.stringify(policy), "utf8").toString("base64");

  return {
    url: `https://${input.bucket}.s3.${input.region}.amazonaws.com/`,
    fields: { ...fields, policy: base64Policy, "x-amz-signature": signPolicy(base64Policy, secretAccessKey, date, input.region) },
    expiresAt,
  };
};

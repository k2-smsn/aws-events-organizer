import { DeleteObjectCommand, S3Client } from "@aws-sdk/client-s3";
import type { Credentials } from "../images/s3-post-policy";

// Created once per Lambda container so warm invocations reuse it. Credentials come from the Lambda execution role.
export const s3 = new S3Client({});

// Set by Terraform in the image Lambdas' environment block.
export const MEDIA_BUCKET = process.env.MEDIA_BUCKET as string;

// The Lambda's own temporary role credentials and region, which Lambda puts in every function's environment. The
// browser's upload form is signed with them, so the upload counts as done BY this Lambda's role (its IAM policy must
// allow s3:PutObject on incoming/*).
export const runtimeCredentials = (): Credentials => ({
  accessKeyId: process.env.AWS_ACCESS_KEY_ID as string,
  secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY as string,
  sessionToken: process.env.AWS_SESSION_TOKEN,
});
export const runtimeRegion = (): string => process.env.AWS_REGION as string;

// True when S3 says the object does not exist. (It says NoSuchKey only because the role may list the bucket; without
// s3:ListBucket a missing object is reported as AccessDenied.)
export const isMissingObject = (err: unknown): boolean =>
  err instanceof Error && (err.name === "NoSuchKey" || err.name === "NotFound");

// Deletes an object and never fails the request: used for clean-up after the database already says what is current.
// A failed delete only leaves an unused file behind (incoming/ files also expire by the bucket's lifecycle rule).
export const deleteQuietly = async (key: string): Promise<void> => {
  try {
    await s3.send(new DeleteObjectCommand({ Bucket: MEDIA_BUCKET, Key: key }));
  } catch (err) {
    console.error(JSON.stringify({ msg: "could not delete media object", key, error: (err as Error).name }));
  }
};

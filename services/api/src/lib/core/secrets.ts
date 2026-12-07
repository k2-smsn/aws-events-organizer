import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

// Secrets (the PayMongo secret key and the webhook signing secret) live in SSM Parameter Store as SecureStrings and are
// read at run time, never baked into the code or the Terraform state. A container keeps what it read for a few minutes,
// so a warm Lambda does not call SSM on every request, but a changed secret is picked up soon.
const ssm = new SSMClient({});
const TTL_MS = 5 * 60_000;
const cache = new Map<string, { value: string; until: number }>();

export const getSecret = async (name: string): Promise<string> => {
  const hit = cache.get(name);
  if (hit && hit.until > Date.now()) return hit.value;
  const res = await ssm.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
  const value = res.Parameter?.Value;
  if (!value) throw new Error(`Secret ${name} is empty or missing`);
  cache.set(name, { value, until: Date.now() + TTL_MS });
  return value;
};

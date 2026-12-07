import {
  AdminAddUserToGroupCommand,
  AdminCreateUserCommand,
  AdminDeleteUserCommand,
  AdminGetUserCommand,
  AdminSetUserPasswordCommand,
  CognitoIdentityProviderClient,
  ListUsersCommand,
  type AttributeType,
} from "@aws-sdk/client-cognito-identity-provider";
import { DeleteObjectsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";
import { BatchWriteCommand, DeleteCommand, GetCommand, PutCommand, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { ddb, TABLE, isConditionFailed } from "../core/db";
import { PERSONAS, type Persona, type PersonaIds } from "./demo-seed";
import { demoLockKey, userProfileKey } from "../core/keys";
import { s3 } from "../core/s3";

// The demo reset's work (12j), step by step. The handler (demo-reset) decides which steps run: the twice-daily RESET wipes the
// table and the media files and writes the seed; the 15-minute GUARD only checks that every demo account is still whole and
// puts the shared password back, and runs a full reset when one is not.

const cognito = new CognitoIdentityProviderClient({});

type Item = Record<string, unknown>;
type Key = { PK: string; SK: string };

// ---- The lock ----

// A run holds the lock for at most 5 minutes (longer than the Lambda's timeout, so a run that died never blocks the next one
// for long). The item's ttl lets DynamoDB remove a leftover later.
export const lockPut = (now: string) => {
  const nowMs = Date.parse(now);
  return {
    TableName: TABLE,
    Item: { ...demoLockKey(), lockedAt: now, lockedUntil: new Date(nowMs + 300_000).toISOString(), ttl: Math.floor(nowMs / 1000) + 3600 },
    ConditionExpression: "attribute_not_exists(#pk) OR #until < :now",
    ExpressionAttributeNames: { "#pk": "PK", "#until": "lockedUntil" },
    ExpressionAttributeValues: { ":now": now },
  };
};

// True when this run got the lock; false when another run holds it.
export const takeLock = async (now: string): Promise<boolean> => {
  try {
    await ddb.send(new PutCommand(lockPut(now)));
    return true;
  } catch (err) {
    if (isConditionFailed(err)) return false;
    throw err;
  }
};

export const releaseLock = async (): Promise<void> => {
  await ddb.send(new DeleteCommand({ TableName: TABLE, Key: demoLockKey() }));
};

// ---- Writing many items ----

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// BatchWriteItem in groups of 25 (its limit). Items DynamoDB did not take (UnprocessedItems, under load) are sent again after a
// short pause; after 8 tries the run fails, and the next reset starts over.
export const batchWrite = async (requests: Item[]): Promise<void> => {
  for (let i = 0; i < requests.length; i += 25) {
    let pending: Item[] = requests.slice(i, i + 25);
    for (let attempt = 1; pending.length > 0; attempt++) {
      if (attempt > 8) throw new Error(`BatchWriteItem left ${pending.length} items unprocessed`);
      if (attempt > 1) await sleep(100 * 2 ** attempt);
      const res = await ddb.send(new BatchWriteCommand({ RequestItems: { [TABLE]: pending } }));
      pending = (res.UnprocessedItems?.[TABLE] as Item[] | undefined) ?? [];
    }
  }
};

// ---- Wiping ----

// The keys of every item but the lock, page by page (a consistent read, so nothing written just before is missed).
export const scanKeysPage = (startKey?: Item) => ({
  TableName: TABLE,
  ProjectionExpression: "#pk, #sk",
  ExpressionAttributeNames: { "#pk": "PK", "#sk": "SK" },
  ConsistentRead: true,
  ...(startKey && { ExclusiveStartKey: startKey }),
});

const isLock = (key: Key) => key.PK === demoLockKey().PK && key.SK === demoLockKey().SK;

// Deletes every item of the table except the lock. Returns how many were deleted. Deleting does not wake either stream reader:
// process-recall reacts only to a new RECALL# item, release-expired-holds only to deletions by TTL.
export const wipeTable = async (): Promise<number> => {
  let deleted = 0;
  let startKey: Item | undefined;
  do {
    const page = await ddb.send(new ScanCommand(scanKeysPage(startKey)));
    const keys = ((page.Items ?? []) as Key[]).filter((k) => !isLock(k));
    await batchWrite(keys.map((k) => ({ DeleteRequest: { Key: { PK: k.PK, SK: k.SK } } })));
    deleted += keys.length;
    startKey = page.LastEvaluatedKey;
  } while (startKey);
  return deleted;
};

// Deletes every uploaded image (media/) and every unfinished upload (incoming/) from the media bucket. Returns how many.
// CloudFront may keep serving a deleted image from its cache for a while; nothing points to it any more.
export const wipeMedia = async (bucket: string): Promise<number> => {
  let deleted = 0;
  for (const prefix of ["media/", "incoming/"]) {
    let token: string | undefined;
    do {
      const page = await s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ...(token && { ContinuationToken: token }) }));
      const objects = (page.Contents ?? []).flatMap((o) => (o.Key ? [{ Key: o.Key }] : []));
      if (objects.length > 0) {
        await s3.send(new DeleteObjectsCommand({ Bucket: bucket, Delete: { Objects: objects, Quiet: true } }));
        deleted += objects.length;
      }
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
  }
  return deleted;
};

// Writes the seed (the table is empty, so no conditions are needed).
export const writeSeed = (items: Item[]): Promise<void> => batchWrite(items.map((Item) => ({ PutRequest: { Item } })));

// ---- The demo accounts ----

const attr = (attrs: AttributeType[] | undefined, name: string) => attrs?.find((a) => a.Name === name)?.Value;
const isUserNotFound = (err: unknown) => err instanceof Error && err.name === "UserNotFoundException";

// A demo account as Cognito has it now: its id (sub) and email, or null when there is none with that email.
export const findUser = async (poolId: string, email: string): Promise<{ sub: string; email: string | undefined } | null> => {
  try {
    const res = await cognito.send(new AdminGetUserCommand({ UserPoolId: poolId, Username: email }));
    const sub = attr(res.UserAttributes, "sub");
    if (!sub) throw new Error("Cognito user has no sub attribute");
    return { sub, email: attr(res.UserAttributes, "email") };
  } catch (err) {
    if (isUserNotFound(err)) return null;
    throw err;
  }
};

// Makes the account exist with the shared password and its groups, and returns its id. An existing account keeps its id, so
// someone signed in with it stays signed in. A new one gets no welcome email (SUPPRESS) and is usable at once: setting a
// permanent password confirms it.
export const ensurePersona = async (poolId: string, p: Persona, password: string): Promise<string> => {
  let sub = (await findUser(poolId, p.email))?.sub;
  if (!sub) {
    const res = await cognito.send(
      new AdminCreateUserCommand({
        UserPoolId: poolId,
        Username: p.email,
        MessageAction: "SUPPRESS",
        UserAttributes: [
          { Name: "email", Value: p.email },
          { Name: "email_verified", Value: "true" },
          { Name: "name", Value: p.name },
        ],
      })
    );
    sub = attr(res.User?.Attributes, "sub");
    if (!sub) throw new Error("AdminCreateUser returned no sub");
  }
  await setPassword(poolId, p.email, password);
  for (const group of p.groups) {
    await cognito.send(new AdminAddUserToGroupCommand({ UserPoolId: poolId, Username: p.email, GroupName: group }));
  }
  return sub;
};

export const setPassword = async (poolId: string, email: string, password: string): Promise<void> => {
  await cognito.send(new AdminSetUserPasswordCommand({ UserPoolId: poolId, Username: email, Password: password, Permanent: true }));
};

// Every demo account, made whole. Returns their ids by persona.
export const ensurePersonas = async (poolId: string, password: string): Promise<PersonaIds> => {
  const ids: Partial<PersonaIds> = {};
  for (const p of PERSONAS) ids[p.key] = await ensurePersona(poolId, p, password);
  return ids as PersonaIds;
};

// Deletes every Cognito user that is not a demo account (public sign-up is off, so these are test users). Returns how many.
export const deleteOtherUsers = async (poolId: string, keep: readonly string[]): Promise<number> => {
  let deleted = 0;
  let token: string | undefined;
  do {
    const page = await cognito.send(new ListUsersCommand({ UserPoolId: poolId, ...(token && { PaginationToken: token }) }));
    for (const u of page.Users ?? []) {
      const sub = attr(u.Attributes, "sub");
      if (!u.Username || (sub && keep.includes(sub))) continue;
      await cognito.send(new AdminDeleteUserCommand({ UserPoolId: poolId, Username: u.Username }));
      deleted++;
    }
    token = page.PaginationToken;
  } while (token);
  return deleted;
};

// ---- The guard ----

// Why the demo needs a full reset, or null when every demo account is whole: it exists in Cognito with its own email, and its
// profile is there with that email (a deleted account leaves a tombstone without one, or nothing).
export const personaProblem = async (poolId: string): Promise<string | null> => {
  for (const p of PERSONAS) {
    const user = await findUser(poolId, p.email);
    if (!user) return `${p.email} is missing`;
    if (user.email?.toLowerCase() !== p.email) return `${p.email} has another email`;
    const profile = await ddb.send(new GetCommand({ TableName: TABLE, Key: userProfileKey(user.sub), ConsistentRead: true }));
    if (profile.Item?.email !== p.email) return `${p.email} has no profile`;
  }
  return null;
};

import { createHmac, timingSafeEqual } from "node:crypto";

// A ticket's QR code is a short text: v1.<eventId>.<userId>.<createdAt in ms, base36>.<signature>
// eventId and userId are random ids, with no name and no email, so the code holds no personal data.
// createdAt is when THIS purchase was made. A ticket bought again after a cancel or refund gets a new createdAt, so its
// code is new and the old one stops matching.
// The signature is the first 16 bytes of an HMAC-SHA256 over everything before it, written in base64url, 22 characters.
// Only the server holds the key, an SSM SecureString, so nobody can make a code for a ticket they do not hold.
// This file only does the maths. It reads no secret and no table, the handlers do, so it is cheap to import.

const VERSION = "v1";
const MAC_BYTES = 16;
const MIN_KEY_LENGTH = 32; // the key script writes 32 random bytes as 44 base64 characters
const MAX_CODE_LENGTH = 300; // a real code is about 110 characters; longer input is refused before any work

const ID = /^[A-Za-z0-9-]{1,64}$/;
const STAMP = /^[0-9a-z]{1,12}$/;
const MAC = /^[A-Za-z0-9_-]{22}$/;

export type TicketCodeParts = { eventId: string; userId: string; createdAtMs: number };

const assertKey = (key: string): void => {
  if (typeof key !== "string" || key.length < MIN_KEY_LENGTH) throw new Error("The QR signing key is missing or too short");
};

const macOf = (key: string, body: string): string => createHmac("sha256", key).update(body).digest().subarray(0, MAC_BYTES).toString("base64url");

// Makes the code for one ticket. Throws on a bad key or ids (a programming or data fault, never a user mistake).
export const signTicketCode = (key: string, parts: TicketCodeParts): string => {
  assertKey(key);
  if (!ID.test(parts.eventId) || !ID.test(parts.userId)) throw new Error("Cannot sign a QR code: bad event or user id");
  if (!Number.isSafeInteger(parts.createdAtMs) || parts.createdAtMs < 0) throw new Error("Cannot sign a QR code: bad ticket time");
  const body = `${VERSION}.${parts.eventId}.${parts.userId}.${parts.createdAtMs.toString(36)}`;
  return `${body}.${macOf(key, body)}`;
};

// Reads a scanned code. Returns what it holds if, and only if, the signature was made with this system's key, otherwise null.
// The shape is checked first, then the signature is compared in constant time.
export const verifyTicketCode = (key: string, code: unknown): TicketCodeParts | null => {
  assertKey(key);
  if (typeof code !== "string" || code.length > MAX_CODE_LENGTH) return null;
  const pieces = code.split(".");
  if (pieces.length !== 5) return null;
  const [version, eventId, userId, stamp, mac] = pieces as [string, string, string, string, string];
  if (version !== VERSION || !ID.test(eventId) || !ID.test(userId) || !STAMP.test(stamp) || !MAC.test(mac)) return null;
  const expected = macOf(key, `${version}.${eventId}.${userId}.${stamp}`);
  if (!timingSafeEqual(Buffer.from(mac), Buffer.from(expected))) return null; // both are 22 characters (MAC regex)
  return { eventId, userId, createdAtMs: parseInt(stamp, 36) };
};

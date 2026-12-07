import { createHmac, timingSafeEqual } from "node:crypto";

// PayMongo signs every webhook. The header looks like t=1496734173,te=<hex>,li=<hex>, where te is test mode and li is live
// mode, and the one that does not apply is empty. The signature is the HMAC-SHA256 of the time, a dot and the raw body,
// keyed with the webhook's own secret. Checking it proves the call really came from PayMongo, so it must run on the RAW
// body, byte for byte.
export type SignatureMode = "test" | "live";

export const parseSignatureHeader = (header: string | undefined): { t: string; te: string; li: string } | null => {
  if (!header) return null;
  const parts: Record<string, string> = {};
  for (const piece of header.split(",")) {
    const i = piece.indexOf("=");
    if (i > 0) parts[piece.slice(0, i).trim()] = piece.slice(i + 1).trim();
  }
  if (!parts.t) return null;
  return { t: parts.t, te: parts.te ?? "", li: parts.li ?? "" };
};

export const computeSignature = (secret: string, timestamp: string, rawBody: string): string =>
  createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");

// No timestamp tolerance on purpose. PayMongo retries a webhook that was not answered with a 2xx status, possibly much
// later, and processing is idempotent, so an old but genuine delivery is harmless.
export const verifyWebhookSignature = (p: { header: string | undefined; rawBody: string; secret: string; mode: SignatureMode }): boolean => {
  const parsed = parseSignatureHeader(p.header);
  if (!parsed || !p.secret) return false;
  const given = (p.mode === "test" ? parsed.te : parsed.li).toLowerCase();
  if (!given) return false;
  const expected = Buffer.from(computeSignature(p.secret, parsed.t, p.rawBody), "utf8");
  const actual = Buffer.from(given, "utf8");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};

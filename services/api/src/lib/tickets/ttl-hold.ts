// Reads one DynamoDB stream record (pure, no AWS SDK, no Zod). Stream records arrive in DynamoDB JSON:
// every value is wrapped in its type letter, e.g. { status: { S: "held" } }.
export type StreamRecord = {
  eventName?: string;
  userIdentity?: { type?: string; principalId?: string };
  dynamodb?: {
    SequenceNumber?: string;
    OldImage?: Record<string, { S?: string } | undefined>;
  };
};

// The hold that AWS deleted.
export type TtlHold = { eventId: string; userId: string; tierId: string; holdExpiresAt: string };

// Returns the hold when this record is a TTL deletion of a HELD ticket, otherwise null.
// The event source mapping already filters for this, but the handler checks again so that a record
// it should not act on (a hand-made delete, a confirmed ticket, a guard item) can never release a slot.
//   REMOVE + userIdentity Service/dynamodb.amazonaws.com = deleted by the TTL service, not by a person or our code
//   OldImage.status = held                               = the ticket was an unpaid hold when it was deleted
export const parseExpiredHold = (record: StreamRecord): TtlHold | null => {
  if (record.eventName !== "REMOVE") return null;
  if (record.userIdentity?.type !== "Service" || record.userIdentity?.principalId !== "dynamodb.amazonaws.com") return null;
  const old = record.dynamodb?.OldImage;
  if (!old || old.status?.S !== "held") return null;
  const eventId = old.eventId?.S;
  const userId = old.userId?.S;
  const tierId = old.tierId?.S;
  const holdExpiresAt = old.holdExpiresAt?.S;
  if (!eventId || !userId || !tierId || !holdExpiresAt) return null;
  return { eventId, userId, tierId, holdExpiresAt };
};
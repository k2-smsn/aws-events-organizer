import { describe, expect, it } from "vitest";
import { parseExpiredHold, type StreamRecord } from "../../../src/lib/tickets/ttl-hold";
import { releasedGuardKey } from "../../../src/lib/core/keys";

// A stream record as AWS delivers it when the TTL service deletes an unpaid held ticket.
const ttlRecord = (): StreamRecord => ({
  eventName: "REMOVE",
  userIdentity: { type: "Service", principalId: "dynamodb.amazonaws.com" },
  dynamodb: {
    SequenceNumber: "111",
    OldImage: {
      status: { S: "held" },
      eventId: { S: "e1" },
      userId: { S: "u1" },
      tierId: { S: "t1" },
      holdExpiresAt: { S: "2030-01-01T00:15:00.000Z" },
    },
  },
});

describe("parseExpiredHold", () => {
  it("a TTL deletion of a held ticket gives the hold", () => {
    expect(parseExpiredHold(ttlRecord())).toEqual({ eventId: "e1", userId: "u1", tierId: "t1", holdExpiresAt: "2030-01-01T00:15:00.000Z" });
  });

  it("ignores everything that is not a REMOVE", () => {
    expect(parseExpiredHold({ ...ttlRecord(), eventName: "MODIFY" })).toBeNull();
    expect(parseExpiredHold({ ...ttlRecord(), eventName: "INSERT" })).toBeNull();
  });

  it("ignores a delete made by a person or our own code (no service identity)", () => {
    const r = ttlRecord();
    delete r.userIdentity;
    expect(parseExpiredHold(r)).toBeNull();
    expect(parseExpiredHold({ ...ttlRecord(), userIdentity: { type: "Service", principalId: "someone.else" } })).toBeNull();
    expect(parseExpiredHold({ ...ttlRecord(), userIdentity: { type: "IAMUser", principalId: "dynamodb.amazonaws.com" } })).toBeNull();
  });

  it("ignores tickets that were not held when deleted, and items without a status (guard items)", () => {
    for (const status of ["confirmed", "cancelled", "refunded", "refund_pending"]) {
      const r = ttlRecord();
      r.dynamodb!.OldImage!.status = { S: status };
      expect(parseExpiredHold(r)).toBeNull();
    }
    const guard = ttlRecord();
    delete guard.dynamodb!.OldImage!.status;
    expect(parseExpiredHold(guard)).toBeNull();
  });

  it("ignores a record with a missing field or no old image", () => {
    for (const field of ["eventId", "userId", "tierId", "holdExpiresAt"]) {
      const r = ttlRecord();
      delete r.dynamodb!.OldImage![field];
      expect(parseExpiredHold(r), field).toBeNull();
    }
    expect(parseExpiredHold({ eventName: "REMOVE", userIdentity: { type: "Service", principalId: "dynamodb.amazonaws.com" } })).toBeNull();
  });
});

describe("releasedGuardKey", () => {
  it("identifies one hold: a later hold by the same student has another key", () => {
    expect(releasedGuardKey("e1", "u1", "2030-01-01T00:15:00.000Z")).toEqual({ PK: "RELEASED#e1#u1#2030-01-01T00:15:00.000Z", SK: "GUARD" });
    expect(releasedGuardKey("e1", "u1", "2030-01-01T00:15:00.000Z")).not.toEqual(releasedGuardKey("e1", "u1", "2030-01-01T02:00:00.000Z"));
  });
});
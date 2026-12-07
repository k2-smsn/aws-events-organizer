import type { QueryCommandInput } from "@aws-sdk/lib-dynamodb";
import { TABLE } from "../core/db";
import { eventPk, TICKET_PREFIX, TIER_PREFIX } from "../core/keys";

// The attendance dashboard: an event's ticket counts per tier and the list of its ticket holders, for officers with
// dashboard.view. Everything is read from the event's own partition, EVENT#id. The tier items carry the counters and the
// TICKET# items are the holders. Names come from the holders' profiles, one BatchGet per page.

type Item = Record<string, unknown>;

// One page of holders. A BatchGet takes at most 100 keys, so one page needs exactly one name read.
export const ATTENDANCE_PAGE_SIZE = 100;

// The list shows real tickets only: a held ticket is a hold waiting for payment, counted in the totals but nobody's ticket yet.
// By default the tickets that count (confirmed, and refund_pending: it was confirmed and its money is going back); ?all=true
// adds the cancelled and refunded ones.
const CURRENT_STATUSES = ["confirmed", "refund_pending"];
const ENDED_STATUSES = ["cancelled", "refunded"];

export const tiersQuery = (eventId: string): QueryCommandInput => ({
  TableName: TABLE,
  KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :tier)",
  ExpressionAttributeNames: { "#pk": "PK", "#sk": "SK" },
  ExpressionAttributeValues: { ":pk": eventPk(eventId), ":tier": TIER_PREFIX },
  ConsistentRead: true,
});

// Limit counts the tickets READ, before the status filter, so a page can come back shorter than 100; nextCursor continues.
export const holdersQuery = (p: { eventId: string; all: boolean; startKey?: Record<string, string> }): QueryCommandInput => {
  const statuses = p.all ? [...CURRENT_STATUSES, ...ENDED_STATUSES] : CURRENT_STATUSES;
  const values: Record<string, string> = Object.fromEntries(statuses.map((s, i) => [`:s${i}`, s]));
  return {
    TableName: TABLE,
    KeyConditionExpression: "#pk = :pk AND begins_with(#sk, :ticket)",
    FilterExpression: `#status IN (${Object.keys(values).join(", ")})`,
    ExpressionAttributeNames: { "#pk": "PK", "#sk": "SK", "#status": "status" },
    ExpressionAttributeValues: { ":pk": eventPk(p.eventId), ":ticket": TICKET_PREFIX, ...values },
    ConsistentRead: true,
    Limit: ATTENDANCE_PAGE_SIZE,
    ...(p.startKey && { ExclusiveStartKey: p.startKey }),
  };
};

const count = (value: unknown): number => (typeof value === "number" ? value : 0);

export type TierCount = { tierId: string; name: string; capacity: number; sold: number; held: number; checkedIn: number };
export type Totals = { capacity: number; sold: number; held: number; checkedIn: number };

// Per tier: sold counts confirmed tickets, held counts holds waiting for payment, taken counts both, and checkedIn counts
// tickets scanned at the door. A tier made before check in existed has no checkedIn counter, so 0. Tiers in name order, then the sums.
export const tierCounts = (tiers: Item[]): { tiers: TierCount[]; totals: Totals } => {
  const rows = tiers
    .map((t) => ({
      tierId: String(t.tierId),
      name: String(t.name),
      capacity: count(t.capacity),
      sold: count(t.sold),
      held: Math.max(0, count(t.taken) - count(t.sold)),
      checkedIn: count(t.checkedIn),
    }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  const totals = rows.reduce((sum, r) => ({ capacity: sum.capacity + r.capacity, sold: sum.sold + r.sold, held: sum.held + r.held, checkedIn: sum.checkedIn + r.checkedIn }), {
    capacity: 0,
    sold: 0,
    held: 0,
    checkedIn: 0,
  });
  return { tiers: rows, totals };
};

// The name shown when a profile could not be read (a deleted account has a tombstone named "Deleted user", so it is found).
export const UNKNOWN_NAME = "Name not available";

export type Holder = {
  name: string;
  tierId: string;
  tierName: string;
  status: string;
  pricePaidCents: number;
  checkedInAt: string | null;
  cancelledAt: string | null;
};

// One row per ticket, no user ids (like the money ledger). Names A to Z within the page.
export const toHolders = (tickets: Item[], names: Map<string, string>, tierNames: Map<string, string>): Holder[] =>
  tickets
    .map((t) => ({
      name: names.get(String(t.userId)) ?? UNKNOWN_NAME,
      tierId: String(t.tierId),
      tierName: tierNames.get(String(t.tierId)) ?? "Removed tier",
      status: String(t.status),
      pricePaidCents: count(t.pricePaidCents),
      checkedInAt: typeof t.checkedInAt === "string" ? t.checkedInAt : null,
      cancelledAt: typeof t.cancelledAt === "string" ? t.cancelledAt : null,
    }))
    .sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()));

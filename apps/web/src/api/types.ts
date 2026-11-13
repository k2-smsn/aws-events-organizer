// Shapes of the API responses (written by hand to match services/api; there is no shared package).
export type Visibility = "public" | "members" | "both";
export type EventStatus = "draft" | "published" | "recalled";
export type RefundPolicy = { type: "none" } | { type: "until-days-before"; days: number };

// One row of GET /events
export type EventCard = {
  eventId: string;
  orgId: string;
  orgName: string | null;
  title: string;
  location: string;
  startsAt: string;
  endsAt: string;
  visibility: Visibility;
  status: EventStatus;
  soldOut: boolean;
  fromPriceCents: number | null;
  earlyBirdActive: boolean;
};

export type EventList = { events: EventCard[]; nextCursor: string | null };

// A tier as GET /events/{eventId} shows it to this viewer.
export type Tier = {
  tierId: string;
  name: string;
  capacity: number;
  available: number;
  soldOut: boolean;
  priceCents: number | null; // null = this viewer cannot buy this tier
  regularPriceCents: number | null;
  earlyBirdActive: boolean;
  earlyBirdUntil: string | null;
};

export type EventDetail = {
  eventId: string;
  orgId: string;
  orgName: string | null;
  title: string;
  description: string;
  location: string;
  startsAt: string;
  endsAt: string;
  visibility: Visibility;
  status: EventStatus;
  refundPolicy?: RefundPolicy;
  soldOut: boolean;
  canManage: boolean;
  recalledAt?: string;
  recallReason?: string;
  tiers: Tier[];
};

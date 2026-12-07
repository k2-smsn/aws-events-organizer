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
  coverUrl: string | null;
};

// GET /orgs/{orgId}/events also says whether the caller manages the org's events (then drafts and recalled events are listed too).
export type OrgEventList = EventList & { canManage: boolean };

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
  // Managers only: the counters and the stored price definitions (to fill the edit forms).
  taken?: number;
  sold?: number;
  prices?: TierPrices;
};

// The prices stored on a tier, in centavos. Which fields exist depends on the event's visibility.
export type TierPrices = {
  memberPriceCents?: number;
  nonMemberPriceCents?: number;
  earlyBird?: { until: string; memberPriceCents?: number; nonMemberPriceCents?: number };
};

export type TicketStatus = "held" | "confirmed" | "cancelled" | "refund_pending" | "refunded";

// The viewer's own ticket on one event (GET /events/{eventId} -> myTicket).
export type MyTicket = {
  tierId: string;
  status: TicketStatus;
  pricePaidCents: number; // for a held ticket: the amount still to be paid
  holdExpiresAt?: string; // held only
  refundableUntil?: string;
  cancelledAt?: string;
  checkedInAt?: string; // set when an officer scanned the ticket at the door
  canCancel: boolean;
};

// GET /events/{eventId}/tickets/qr: the signed text the ticket's QR code is drawn from.
export type TicketCode = { code: string };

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
  myTicket: MyTicket | null;
  coverUrl: string | null;
  updatedAt: string;
  recalledAt?: string;
  recallReason?: string;
  tiers: Tier[];
  recallJob?: { status: string; counts?: Record<string, number> } | null; // managers of a recalled event only
};

// One row of GET /me/tickets
export type TicketRow = {
  eventId: string;
  orgId: string;
  orgName: string | null;
  title: string | null;
  location: string | null;
  startsAt: string;
  endsAt: string | null;
  eventStatus: EventStatus | null;
  tierId: string;
  tierName: string | null;
  status: TicketStatus;
  pricePaidCents: number; // for a held ticket: the amount still to be paid
  holdExpiresAt?: string;
  refundableUntil?: string;
  createdAt: string;
  confirmedAt?: string;
  cancelledAt?: string;
  checkedInAt?: string;
  canCancel: boolean;
};

export type TicketList = { tickets: TicketRow[]; nextCursor: string | null };

// GET /me/payments (12e): the caller's payments whose money arrived, newest first.
export type PaymentRowStatus = "paid" | "refund_pending" | "refunded";
export type PaymentRow = {
  paymentId: string;
  kind: "ticket" | "membership";
  amountCents: number;
  currency: string;
  status: PaymentRowStatus;
  paidAt: string;
  refundedAt: string | null;
  orgId: string | null;
  eventId: string | null;
  title: string | null; // the event's title or the org's name
  refundableUntil: string | null; // a membership fee's 28-day refund window
  canRefund: boolean; // a fee the caller can take back now
};
export type PaymentList = { payments: PaymentRow[]; nextCursor: string | null };

// The answer of POST /events/{eventId}/tickets: free = confirmed at once, paid = a timed hold.
export type ClaimResult = { eventId: string; tierId: string; status: "confirmed" | "held"; holdExpiresAt?: string };

// The answer of POST /events/{eventId}/tickets/checkout: the PayMongo page to send the browser to.
export type CheckoutResult = { checkoutUrl: string; holdExpiresAt: string };

export type Org = {
  orgId: string;
  name: string;
  description: string;
  status: string;
  applicationsOpenAt: string | null;
  applicationsCloseAt: string | null;
  // The membership fee in centavos (null = free) and the date every paid membership ends.
  membershipFeeCents: number | null;
  membershipExpiresAt: string | null;
  logoUrl: string | null;
  // status "inactive" (Step 12d): the admin deactivated it, when and why (both null while active).
  deactivatedAt: string | null;
  deactivateReason: string | null;
};

// The answer of POST /orgs/{orgId}/deactivate: how many upcoming events were recalled, and how many could not be yet.
export type DeactivateResult = { recalled: number; failed: number };

// The answer of DELETE /me or DELETE /users/{email} that went through (13d): what happened to the account's things.
export type DeleteAccountResult = {
  userId: string;
  deleted: true;
  ticketsReleased: number;
  ticketsCancelled: number;
  ticketsDeleted: number;
  membershipsDeleted: number;
  itemsDeleted: number;
};

// The answer of POST /orgs/{orgId}/membership/checkout: the PayMongo page to send the browser to.
export type MembershipCheckoutResult = { checkoutUrl: string };

export type OrgList = { orgs: Org[] };

// A membership's status. removed = an officer removed an approved member (Step 12c); like rejected, they may apply again.
export type MemberStatus = "pending" | "approved" | "rejected" | "removed";

export type Membership = {
  orgId: string;
  orgName: string | null;
  status: MemberStatus;
  appliedAt: string;
  decidedAt: string | null;
  roleId: string | null;
  roleTitle: string | null;
  isDirector: boolean;
  permissions: string[];
  // The term and fee: paid up until (null = not paid, or a free org), whether this counts as an active membership now, what the
  // org charges, when its current term ends, and whether the pay or Renew button should show (the server decides).
  expiresAt: string | null;
  active: boolean;
  feeCents: number | null;
  termEndsAt: string | null;
  canPay: boolean;
  canRenew: boolean;
  orgActive: boolean; // false while the admin has deactivated the org (Step 12d)
};

export type MembershipList = { memberships: Membership[] };

// One inbox note (GET /me/notifications). The wording is fixed when the note is written. eventId or orgId says what it is about.
export type InboxNote = {
  id: string;
  kind: string;
  title: string;
  body: string;
  eventId?: string;
  orgId?: string;
  createdAt: string;
  readAt: string | null;
};

// unreadCount counts the unread notes in THIS page only.
export type InboxPage = { notifications: InboxNote[]; unreadCount: number; nextCursor: string | null };

// One row of GET /orgs/{orgId}/members. A plain member gets the roster (name and role only); someone with members.review
// also gets the rest.
export type MemberRow = {
  userId: string;
  name: string;
  roleId: string | null;
  roleTitle: string | null;
  email?: string;
  status?: MemberStatus;
  appliedAt?: string;
  decidedAt?: string | null;
  removedAt?: string | null;
  expiresAt?: string | null; // membership fee paid up until (null = no expiry)
  refundRequested?: boolean; // the member's fee refund is on its way (12e: asked by the member, or by a removal)
};

export type MemberList = { members: MemberRow[] };

// GET /orgs/{orgId}/roles (Director only): the custom roles and the fixed permission list with labels.
export type Role = { roleId: string; title: string; permissions: string[]; createdAt: string; updatedAt?: string };
export type PermissionInfo = { id: string; label: string; description: string };
export type RoleList = { roles: Role[]; availablePermissions: PermissionInfo[] };

// GET /me: who the token belongs to, and the global groups ("admin" sees the admin page).
export type Me = { userId: string; groups: string[] };

// GET /orgs/{orgId}/logs (logs.view, 12b): the org's activity log, newest first. text = the API's sentence; changes = each
// edited field before and after; details = what a creation or one-off action was made with. Money is already "PHP 150.00".
export type LogValue = string | number | boolean | null;
export type LogRow = {
  id: string;
  at: string;
  action: string;
  text: string;
  actorId: string;
  actorName: string | null;
  changes: { field: string; from: LogValue; to: LogValue }[];
  details: Record<string, LogValue>;
};
export type LogPage = { entries: LogRow[]; nextCursor: string | null };

// GET /orgs/{orgId}/money (officers, 12k): the org's money totals and its lines, newest first.
export type MoneyLine = {
  id: string;
  at: string;
  flow: "in" | "out" | "reversed";
  amountCents: number;
  purpose: "ticket" | "membership";
  userName: string | null;
  eventId: string | null;
  eventTitle: string | null;
  reason: string | null;
};
export type MoneyPage = { totals: { inCents: number; outCents: number; netCents: number }; lines: MoneyLine[]; nextCursor: string | null };

// GET /orgs/{orgId}/events/{eventId}/attendance (Step 15): the counts come with every page; holders are one page, names A to Z.
export type AttendanceCounts = { capacity: number; sold: number; held: number; checkedIn: number };
export type TierAttendance = AttendanceCounts & { tierId: string; name: string };
export type Holder = {
  name: string;
  tierId: string;
  tierName: string;
  status: "confirmed" | "refund_pending" | "cancelled" | "refunded";
  pricePaidCents: number;
  checkedInAt: string | null;
  cancelledAt: string | null;
};
export type AttendancePage = { totals: AttendanceCounts; tiers: TierAttendance[]; holders: Holder[]; nextCursor: string | null };

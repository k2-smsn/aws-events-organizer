import { logItem, type LogAction, type LogEntry } from "./activity-log";
import { tierSummary, type TierInput, type Visibility, type RefundPolicy } from "./event-model";
import {
  ORGS_PK,
  eventGsi1,
  eventGsi2,
  eventMetaKey,
  memberGsi1,
  memberKey,
  orgMetaKey,
  orgNameKey,
  roleKey,
  termEndGsi3,
  ticketGsi1,
  ticketKey,
  tierKey,
  titleKey,
  userProfileKey,
} from "./keys";
import { noteItem } from "./notification-items";
import { ticketConfirmedText } from "./notification-rules";
import { DIRECTOR_ROLE_ID, type Permission } from "./permissions";

// The demo's seed (12j): the five public demo accounts and the data every reset writes after wiping the table, so each role has
// something to try at once. Items are built with the same key and item builders the API uses, so they look exactly like items
// the API wrote. Ids are fixed (a link to a demo event keeps working across resets); event times are counted from the reset, so
// the events are always upcoming. No payments: visitors pay for real with PayMongo's test card.
//   Example: the reset at 12:00 Philippine time -> the Open Lab runs 13:00 to 24:00 and Dan's ticket can be checked in all
//   afternoon; the hackathon is 7 days later at 09:00.

export type PersonaKey = "admin" | "director" | "officer" | "student" | "student2";
export type Persona = { key: PersonaKey; email: string; name: string; groups: readonly ("student" | "admin")[] };

export const PERSONAS: readonly Persona[] = [
  { key: "admin", email: "admin@example.com", name: "Andrea Reyes", groups: ["student", "admin"] },
  { key: "director", email: "director@example.com", name: "Ben Santos", groups: ["student"] },
  { key: "officer", email: "officer@example.com", name: "Carla Cruz", groups: ["student"] },
  { key: "student", email: "student@example.com", name: "Dan Lim", groups: ["student"] },
  { key: "student2", email: "student2@example.com", name: "Ella Garcia", groups: ["student"] },
];

// Each persona's user id (the Cognito sub), known only once the users exist.
export type PersonaIds = Record<PersonaKey, string>;

// Fixed ids of the seeded things.
export const DEMO_IDS = {
  codingOrg: "d0000000-0000-4000-8000-000000000001",
  photoOrg: "d0000000-0000-4000-8000-000000000002",
  codingTerm: "d0000000-0000-4000-8000-000000000011",
  photoTerm: "d0000000-0000-4000-8000-000000000012",
  officerRole: "d0000000-0000-4000-8000-000000000021",
  openLab: "d0000000-0000-4000-8000-000000000031",
  workshop: "d0000000-0000-4000-8000-000000000032",
  hackathon: "d0000000-0000-4000-8000-000000000033",
  photoWalk: "d0000000-0000-4000-8000-000000000034",
  draft: "d0000000-0000-4000-8000-000000000035",
  openLabTier: "d0000000-0000-4000-8000-000000000041",
  workshopTier: "d0000000-0000-4000-8000-000000000042",
  hackathonTier: "d0000000-0000-4000-8000-000000000043",
  photoWalkTier: "d0000000-0000-4000-8000-000000000044",
  draftTier: "d0000000-0000-4000-8000-000000000045",
} as const;

type Item = Record<string, unknown>;

// An hour from the reset: the reset time rounded down to the hour, plus `hours`.
const fromHour = (now: string, hours: number): string => {
  const ms = Date.parse(now);
  return new Date(ms - (ms % 3_600_000) + hours * 3_600_000).toISOString();
};

// A Philippine wall-clock time `days` after the reset's Philippine date (UTC+8, no daylight saving).
//   Example: reset 2026-12-06T04:00Z (12:00 PH), phTime(now, 7, 9) -> 2026-12-13T01:00:00.000Z (09:00 PH)
export const phTime = (now: string, days: number, hour: number): string => {
  const ph = new Date(Date.parse(now) + 8 * 3_600_000);
  return new Date(Date.UTC(ph.getUTCFullYear(), ph.getUTCMonth(), ph.getUTCDate() + days, hour - 8)).toISOString();
};

type SeedEvent = {
  eventId: string;
  orgId: string;
  title: string;
  description: string;
  location: string;
  startsAt: string;
  endsAt: string;
  visibility: Visibility;
  status: "draft" | "published";
  refundPolicy: RefundPolicy;
  tier: TierInput & { tierId: string };
};

// The seeded events, as create-event would receive them (tests run them through its schema).
export const seedEvents = (now: string): SeedEvent[] => [
  {
    eventId: DEMO_IDS.openLab,
    orgId: DEMO_IDS.codingOrg,
    title: "Open Lab",
    description: "Bring your laptop and your questions. Dan has a ticket: sign in as the officer and check him in.",
    location: "Baguio City Library, Room 2",
    startsAt: fromHour(now, 1),
    endsAt: fromHour(now, 12),
    visibility: "public",
    status: "published",
    refundPolicy: { type: "none" },
    tier: { tierId: DEMO_IDS.openLabTier, name: "General", capacity: 30, nonMemberPriceCents: 0 },
  },
  {
    eventId: DEMO_IDS.workshop,
    orgId: DEMO_IDS.codingOrg,
    title: "Intro to Web Development",
    description: "A free first workshop: HTML, CSS and a little JavaScript.",
    location: "Saint Louis University, Room 301",
    startsAt: phTime(now, 3, 14),
    endsAt: phTime(now, 3, 17),
    visibility: "public",
    status: "published",
    refundPolicy: { type: "none" },
    tier: { tierId: DEMO_IDS.workshopTier, name: "General", capacity: 25, nonMemberPriceCents: 0 },
  },
  {
    eventId: DEMO_IDS.hackathon,
    orgId: DEMO_IDS.codingOrg,
    title: "Hackathon Night",
    description: "Build something in one evening. Members pay less.",
    location: "Baguio Convention Center, Hall B",
    startsAt: phTime(now, 7, 17),
    endsAt: phTime(now, 7, 23),
    visibility: "both",
    status: "published",
    refundPolicy: { type: "until-days-before", days: 3 },
    tier: { tierId: DEMO_IDS.hackathonTier, name: "Regular", capacity: 40, memberPriceCents: 10_000, nonMemberPriceCents: 15_000 },
  },
  {
    eventId: DEMO_IDS.photoWalk,
    orgId: DEMO_IDS.photoOrg,
    title: "Photo Walk at Burnham Park",
    description: "Morning light around the lake. Any camera, phones too.",
    location: "Burnham Park, Baguio",
    startsAt: phTime(now, 5, 6),
    endsAt: phTime(now, 5, 9),
    visibility: "public",
    status: "published",
    refundPolicy: { type: "until-days-before", days: 2 },
    tier: { tierId: DEMO_IDS.photoWalkTier, name: "General", capacity: 25, nonMemberPriceCents: 20_000 },
  },
  {
    eventId: DEMO_IDS.draft,
    orgId: DEMO_IDS.codingOrg,
    title: "Git Basics",
    description: "Still a draft: only officers see it.",
    location: "Baguio City Library, Room 2",
    startsAt: phTime(now, 14, 14),
    endsAt: phTime(now, 14, 16),
    visibility: "public",
    status: "draft",
    refundPolicy: { type: "none" },
    tier: { tierId: DEMO_IDS.draftTier, name: "General", capacity: 20, nonMemberPriceCents: 0 },
  },
];

// The seeded orgs. The Coding Guild is free; the Photography Society charges PHP 150.00 for its term. Both terms run 180 days.
const ORGS = [
  { orgId: DEMO_IDS.codingOrg, termId: DEMO_IDS.codingTerm, name: "Baguio Coding Guild", description: "Students who build software together.", feeCents: 0 },
  {
    orgId: DEMO_IDS.photoOrg,
    termId: DEMO_IDS.photoTerm,
    name: "Highland Photography Society",
    description: "Photo walks and workshops around Baguio.",
    feeCents: 15_000,
  },
];

const OFFICER_ROLE = { title: "Events Officer", permissions: ["events.manage", "events.checkin"] as Permission[] };

// Every item of the seed. `now` is the reset time; activity log entries are spread over the minutes before it, in the order
// the changes would have happened.
export const seedItems = (now: string, ids: PersonaIds): Item[] => {
  const name = (key: PersonaKey) => PERSONAS.find((p) => p.key === key)!.name;
  const email = (key: PersonaKey) => PERSONAS.find((p) => p.key === key)!.email;
  const termEnds = phTime(now, 180, 0);
  const items: Item[] = [];

  const logs: Omit<LogEntry, "now">[] = [];
  const log = (orgId: string, action: LogAction, actor: PersonaKey, rest: Omit<LogEntry, "now" | "orgId" | "action" | "actor"> = {}) =>
    logs.push({ orgId, action, actor: { id: ids[actor], name: name(actor) }, ...rest });

  for (const p of PERSONAS) {
    items.push({ ...userProfileKey(ids[p.key]), userId: ids[p.key], email: p.email, name: p.name, createdAt: now });
  }

  // A membership as the API leaves it once approved (and, for officers, given a role).
  const member = (orgId: string, termId: string, key: PersonaKey, extra: Item): Item => ({
    ...memberKey(orgId, ids[key]),
    ...memberGsi1(ids[key], orgId),
    orgId,
    userId: ids[key],
    name: name(key),
    email: email(key),
    appliedAt: now,
    status: "approved",
    decidedAt: now,
    joinedTermId: termId,
    ...extra,
  });

  for (const org of ORGS) {
    items.push({
      ...orgMetaKey(org.orgId),
      GSI2PK: ORGS_PK,
      GSI2SK: org.name.toLowerCase(),
      ...termEndGsi3(termEnds),
      orgId: org.orgId,
      name: org.name,
      description: org.description,
      status: "active",
      applicationsOpenAt: null,
      applicationsCloseAt: null,
      directorId: ids.director,
      termId: org.termId,
      membershipExpiresAt: termEnds,
      ...(org.feeCents > 0 && { membershipFeeCents: org.feeCents }),
      createdBy: ids.admin,
      createdAt: now,
    });
    items.push({ ...orgNameKey(org.name), orgId: org.orgId });
    items.push(member(org.orgId, org.termId, "director", { roleId: DIRECTOR_ROLE_ID, decidedBy: ids.admin }));
    log(org.orgId, "org.created", "admin", { target: { name: org.name }, details: { name: org.name, description: org.description } });
    log(org.orgId, "org.director_set", "admin", { target: { userId: ids.director, name: name("director") }, changes: [{ field: "directorId", from: null, to: ids.director }] });
  }

  // The Coding Guild: Carla is the Events Officer, Dan a member, Ella's application waits for the Director.
  const coding = DEMO_IDS.codingOrg;
  items.push({ ...roleKey(coding, DEMO_IDS.officerRole), orgId: coding, roleId: DEMO_IDS.officerRole, ...OFFICER_ROLE, createdBy: ids.director, createdAt: now, updatedAt: now });
  items.push({ ...titleKey(coding, OFFICER_ROLE.title), roleId: DEMO_IDS.officerRole });
  items.push(member(coding, DEMO_IDS.codingTerm, "officer", { roleId: DEMO_IDS.officerRole, decidedBy: ids.director }));
  items.push(member(coding, DEMO_IDS.codingTerm, "student", { decidedBy: ids.director }));
  items.push({ ...memberKey(coding, ids.student2), ...memberGsi1(ids.student2, coding), orgId: coding, userId: ids.student2, name: name("student2"), email: email("student2"), status: "pending", appliedAt: now });
  log(coding, "role.created", "director", { target: { roleId: DEMO_IDS.officerRole, name: OFFICER_ROLE.title }, details: { title: OFFICER_ROLE.title, permissions: OFFICER_ROLE.permissions.join(", ") } });
  log(coding, "member.approved", "director", { target: { userId: ids.officer, name: name("officer") } });
  log(coding, "member.role_set", "director", { target: { userId: ids.officer, name: name("officer") }, changes: [{ field: "roleId", from: null, to: DEMO_IDS.officerRole }] });
  log(coding, "member.approved", "director", { target: { userId: ids.student, name: name("student") } });

  // The events, each with its one tier, as create-event writes them. Dan's ticket for the Open Lab is the only one taken.
  for (const ev of seedEvents(now)) {
    const { tierId, ...tier } = ev.tier;
    const taken = ev.eventId === DEMO_IDS.openLab ? 1 : 0;
    items.push({
      ...eventMetaKey(ev.eventId),
      ...eventGsi1(ev.orgId, ev.startsAt),
      ...(ev.status === "published" ? eventGsi2(ev.startsAt) : {}),
      eventId: ev.eventId,
      orgId: ev.orgId,
      title: ev.title,
      description: ev.description,
      location: ev.location,
      startsAt: ev.startsAt,
      endsAt: ev.endsAt,
      visibility: ev.visibility,
      status: ev.status,
      refundPolicy: ev.refundPolicy,
      soldOut: false,
      tierSummary: [tierSummary(tierId, tier)],
      createdBy: ids.director,
      createdAt: now,
      updatedAt: now,
    });
    items.push({ ...tierKey(ev.eventId, tierId), tierId, ...tier, eventId: ev.eventId, taken, sold: taken, createdAt: now, updatedAt: now });
    log(ev.orgId, "event.created", "director", {
      target: { eventId: ev.eventId, name: ev.title },
      details: { status: ev.status, startsAt: ev.startsAt, endsAt: ev.endsAt, location: ev.location, visibility: ev.visibility, tiers: `${tier.name} (${tier.capacity})` },
    });
  }

  const lab = seedEvents(now)[0];
  items.push({
    ...ticketKey(lab.eventId, ids.student),
    ...ticketGsi1(ids.student, lab.startsAt),
    eventId: lab.eventId,
    orgId: lab.orgId,
    userId: ids.student,
    tierId: lab.tier.tierId,
    pricePaidCents: 0,
    startsAt: lab.startsAt,
    createdAt: now,
    status: "confirmed",
    confirmedAt: now,
  });
  items.push(noteItem({ userId: ids.student, now, text: ticketConfirmedText(lab.title), refs: { eventId: lab.eventId } }).Put!.Item as Item);

  // The log entries, one second apart, ending at the reset time.
  const nowMs = Date.parse(now);
  logs.forEach((entry, i) => {
    const at = new Date(nowMs - (logs.length - 1 - i) * 1000).toISOString();
    items.push(logItem({ ...entry, now: at }).Put!.Item as Item);
  });

  return items;
};

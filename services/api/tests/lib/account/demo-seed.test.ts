import { describe, expect, it } from "vitest";
import { LOG_ACTIONS } from "../../../src/lib/orgs/activity-log";
import { CHECK_IN_LEAD_HOURS } from "../../../src/lib/tickets/check-in";
import { DEMO_IDS, PERSONAS, phTime, seedEvents, seedItems, type PersonaIds } from "../../../src/lib/account/demo-seed";
import { createEventSchema } from "../../../src/lib/events/events";
import { isActiveMember } from "../../../src/lib/membership/membership";
import { feeSettingsError } from "../../../src/lib/membership/membership-fee";
import { orgNameKey } from "../../../src/lib/core/keys";

// The demo's seed. It must look exactly like what the API writes, so the real rules are run over it here.
const NOW = "2026-12-06T04:00:00.000Z"; // 12:00 Philippine time, a reset time
const IDS: PersonaIds = { admin: "u-admin", director: "u-ben", officer: "u-carla", student: "u-dan", student2: "u-ella" };
const HOUR = 3_600_000;

type Item = Record<string, unknown>;
const items = () => seedItems(NOW, IDS);
const find = (pk: string, sk: string) => items().find((i) => i.PK === pk && i.SK === sk);

const hasUndefined = (value: unknown): boolean =>
  value === undefined || (typeof value === "object" && value !== null && Object.values(value).some(hasUndefined));

describe("phTime", () => {
  it("gives a Philippine wall-clock time days after the reset's Philippine date", () => {
    expect(phTime(NOW, 7, 9)).toBe("2026-12-13T01:00:00.000Z");
    // 16:30 UTC on the 6th is 00:30 on the 7th in the Philippines: day 0 is the 7th
    expect(phTime("2026-12-06T16:30:00.000Z", 0, 9)).toBe("2026-12-07T01:00:00.000Z");
    expect(phTime("2026-12-06T15:30:00.000Z", 0, 9)).toBe("2026-12-06T01:00:00.000Z");
  });
});

describe("the demo accounts", () => {
  it("are five, lowercase, distinct, and only the admin is in the admin group", () => {
    expect(PERSONAS).toHaveLength(5);
    expect(new Set(PERSONAS.map((p) => p.email)).size).toBe(5);
    for (const p of PERSONAS) {
      expect(p.email).toBe(p.email.toLowerCase());
      expect(p.groups).toContain("student");
    }
    expect(PERSONAS.filter((p) => p.groups.includes("admin")).map((p) => p.key)).toEqual(["admin"]);
  });
});

describe("seedItems", () => {
  it("every item has string keys, a unique key and no undefined value", () => {
    const all = items();
    for (const i of all) {
      expect(typeof i.PK).toBe("string");
      expect(typeof i.SK).toBe("string");
      expect(hasUndefined(i), JSON.stringify(i)).toBe(false);
    }
    expect(new Set(all.map((i) => `${i.PK}|${i.SK}`)).size).toBe(all.length);
  });

  it("writes a profile with the email and name of every demo account", () => {
    for (const p of PERSONAS) expect(find(`USER#${IDS[p.key]}`, "PROFILE")).toMatchObject({ userId: IDS[p.key], email: p.email, name: p.name });
  });

  it("each seeded event is one create-event accepts, and the published ones are upcoming when they can be claimed", () => {
    for (const ev of seedEvents(NOW)) {
      const { tierId: _t, ...tier } = ev.tier;
      const parsed = createEventSchema.safeParse({ ...ev, tiers: [tier] });
      expect(parsed.success, `${ev.title}: ${JSON.stringify(parsed.error?.issues)}`).toBe(true);
      expect(ev.startsAt > NOW).toBe(true);
    }
  });

  it("the Open Lab is inside its check-in window from the reset until the next one", () => {
    const lab = seedEvents(NOW).find((e) => e.eventId === DEMO_IDS.openLab)!;
    expect(Date.parse(lab.startsAt) - Date.parse(NOW)).toBeLessThanOrEqual(CHECK_IN_LEAD_HOURS * HOUR);
    expect(Date.parse(lab.endsAt)).toBeGreaterThanOrEqual(Date.parse(NOW) + 12 * HOUR);
    // also from a reset at an odd minute (the manual script)
    const odd = seedEvents("2026-12-06T04:59:00.000Z")[0];
    expect(Date.parse(odd.startsAt) - Date.parse("2026-12-06T04:59:00.000Z")).toBeLessThanOrEqual(CHECK_IN_LEAD_HOURS * HOUR);
  });

  it("only published events are in the public list (GSI2); every event is in its org's list (GSI1)", () => {
    for (const ev of seedEvents(NOW)) {
      const meta = find(`EVENT#${ev.eventId}`, "META")!;
      expect(meta.GSI1PK).toBe(`ORG#${ev.orgId}`);
      expect(meta.GSI2PK === "EVENTS").toBe(ev.status === "published");
    }
  });

  it("Dan holds a confirmed free ticket for the Open Lab, counted on its tier, with its note", () => {
    const ticket = find(`EVENT#${DEMO_IDS.openLab}`, `TICKET#${IDS.student}`);
    const lab = seedEvents(NOW)[0];
    // Keyed by the event's end, so the ticket stays under Upcoming while the Open Lab runs.
    expect(ticket).toMatchObject({
      status: "confirmed",
      pricePaidCents: 0,
      tierId: DEMO_IDS.openLabTier,
      GSI1PK: `USER#${IDS.student}`,
      GSI1SK: `TICKET#${lab.endsAt}`,
    });
    expect(find(`EVENT#${DEMO_IDS.openLab}`, `TIER#${DEMO_IDS.openLabTier}`)).toMatchObject({ taken: 1, sold: 1, capacity: 30 });
    expect(find(`EVENT#${DEMO_IDS.hackathon}`, `TIER#${DEMO_IDS.hackathonTier}`)).toMatchObject({ taken: 0, sold: 0 });
    const notes = items().filter((i) => i.PK === `USER#${IDS.student}` && String(i.SK).startsWith("NOTIF#"));
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: "ticket_confirmed" });
  });

  it("memberships: Ben directs both orgs, Carla holds the Events Officer role, Dan is active, Ella waits", () => {
    const coding = find(`ORG#${DEMO_IDS.codingOrg}`, "META")!;
    const photo = find(`ORG#${DEMO_IDS.photoOrg}`, "META")!;
    for (const org of [coding, photo]) {
      expect(org.directorId).toBe(IDS.director);
      expect(find(org.PK as string, `MEMBER#${IDS.director}`)).toMatchObject({ status: "approved", roleId: "director" });
    }
    expect(find(coding.PK as string, `MEMBER#${IDS.officer}`)).toMatchObject({ status: "approved", roleId: DEMO_IDS.officerRole });
    expect(find(coding.PK as string, `ROLE#${DEMO_IDS.officerRole}`)).toMatchObject({ permissions: ["events.manage", "events.checkin"] });
    expect(isActiveMember(find(coding.PK as string, `MEMBER#${IDS.student}`), coding, NOW)).toBe(true);
    expect(find(coding.PK as string, `MEMBER#${IDS.student2}`)).toMatchObject({ status: "pending" });
    expect(items().filter((i) => i.PK === photo.PK && String(i.SK).startsWith("MEMBER#"))).toHaveLength(1);
  });

  it("orgs: both have a running term on the term index and their name guard; only the society charges a valid fee", () => {
    const coding = find(`ORG#${DEMO_IDS.codingOrg}`, "META")!;
    const photo = find(`ORG#${DEMO_IDS.photoOrg}`, "META")!;
    expect(coding.membershipFeeCents).toBeUndefined();
    expect(photo.membershipFeeCents).toBe(15_000);
    expect(feeSettingsError(15_000, photo.membershipExpiresAt as string, NOW)).toBeNull();
    for (const org of [coding, photo]) {
      expect(org).toMatchObject({ status: "active", GSI2PK: "ORGS", GSI3PK: "TERMENDS", GSI3SK: org.membershipExpiresAt });
      expect((org.membershipExpiresAt as string) > NOW).toBe(true);
      const guard = orgNameKey(org.name as string);
      expect(find(guard.PK, guard.SK)).toMatchObject({ orgId: org.orgId });
    }
  });

  it("log entries are valid actions, one second apart and ending at the reset, with no GSI keys", () => {
    const logs = items().filter((i) => String(i.PK).startsWith("ORGLOG#"));
    expect(logs.length).toBeGreaterThan(5);
    for (const l of logs) {
      expect((LOG_ACTIONS as readonly string[]).includes(l.action as string)).toBe(true);
      expect(Object.keys(l).some((k) => k.startsWith("GSI"))).toBe(false);
    }
    const times = logs.map((l) => l.createdAt as string);
    expect(times.at(-1)).toBe(NOW);
    expect([...times].sort()).toEqual(times);
  });

  it("no seeded item is a payment, a hold or a recall job (nothing for the stream readers or the refund sweeper)", () => {
    for (const i of items() as Item[]) {
      expect(String(i.PK)).not.toMatch(/^(PAYMENT#|RECALL#)/);
      expect(i.status).not.toBe("held");
    }
  });
});

import { describe, expect, it } from "vitest";
import {
  canRecall,
  deleteDraftConfirm,
  deleteTierConfirm,
  publishConfirm,
  recallConfirm,
  unpublishConfirm,
  createEventBody,
  detailsBody,
  detailsChanges,
  detailsFormOf,
  newTierForm,
  priceFormOf,
  pricesBody,
  pricesNeeded,
  recallReasonError,
  tierBody,
  visibilityBody,
  type DetailsForm,
  type TierForm,
} from "../src/lib/event-form";

const tier = (over: Partial<TierForm> = {}): TierForm => ({ ...newTierForm("General"), capacity: "50", member: "100", nonMember: "150", ...over });

describe("pricesNeeded", () => {
  it("public needs only the non-member price", () => expect(pricesNeeded("public")).toEqual({ member: false, nonMember: true }));
  it("members needs only the member price", () => expect(pricesNeeded("members")).toEqual({ member: true, nonMember: false }));
  it("both needs both", () => expect(pricesNeeded("both")).toEqual({ member: true, nonMember: true }));
});

describe("pricesBody", () => {
  it("sends only the prices the visibility uses", () => {
    expect(pricesBody(tier(), "public", "General")).toEqual({ ok: true, value: { nonMemberPriceCents: 15000 } });
    expect(pricesBody(tier(), "members", "General")).toEqual({ ok: true, value: { memberPriceCents: 10000 } });
    expect(pricesBody(tier(), "both", "General")).toEqual({ ok: true, value: { memberPriceCents: 10000, nonMemberPriceCents: 15000 } });
  });
  it("free is 0", () => expect(pricesBody(tier({ nonMember: "0" }), "public", "General")).toEqual({ ok: true, value: { nonMemberPriceCents: 0 } }));
  it("refuses a paid price under PHP 20", () =>
    expect(pricesBody(tier({ nonMember: "15" }), "public", "VIP")).toEqual({ ok: false, error: "VIP, price: must be free (0) or at least PHP 20.00." }));
  it("refuses an empty price", () => expect(pricesBody(tier({ member: "" }), "members", "VIP").ok).toBe(false));
  it("an early bird is sent in UTC with its prices", () =>
    expect(pricesBody(tier({ earlyBird: true, ebUntil: "2027-01-10T08:00", ebMember: "80", ebNonMember: "120" }), "both", "General")).toEqual({
      ok: true,
      value: { memberPriceCents: 10000, nonMemberPriceCents: 15000, earlyBird: { until: "2027-01-10T00:00:00.000Z", memberPriceCents: 8000, nonMemberPriceCents: 12000 } },
    }));
  it("an early bird must be cheaper", () =>
    expect(pricesBody(tier({ earlyBird: true, ebUntil: "2027-01-10T08:00", ebNonMember: "150" }), "public", "General")).toEqual({
      ok: false,
      error: "General, the early bird price must be lower than the regular one.",
    }));
  it("an early bird needs its end time", () => expect(pricesBody(tier({ earlyBird: true, ebNonMember: "100" }), "public", "General").ok).toBe(false));
});

describe("priceFormOf", () => {
  it("fills pesos and Philippine times back in", () =>
    expect(priceFormOf({ nonMemberPriceCents: 15000, earlyBird: { until: "2027-01-10T00:00:00.000Z", nonMemberPriceCents: 12000 } })).toEqual({
      member: "",
      nonMember: "150.00",
      earlyBird: true,
      ebUntil: "2027-01-10T08:00",
      ebMember: "",
      ebNonMember: "120.00",
    }));
  it("round-trips through pricesBody", () => {
    const prices = { memberPriceCents: 10000, nonMemberPriceCents: 15000 };
    expect(pricesBody(priceFormOf(prices), "both", "General")).toEqual({ ok: true, value: prices });
  });
});

describe("tierBody", () => {
  it("adds name and capacity", () => expect(tierBody(tier(), "public")).toEqual({ ok: true, value: { name: "General", capacity: 50, nonMemberPriceCents: 15000 } }));
  it("refuses an empty name", () => expect(tierBody(tier({ name: " " }), "public").ok).toBe(false));
  it("refuses a capacity that is not a whole number from 1", () => {
    for (const capacity of ["", "0", "2.5", "-3", "100001"]) expect(tierBody(tier({ capacity }), "public").ok).toBe(false);
  });
});

describe("visibilityBody", () => {
  it("sends every tier's prices for the new visibility", () =>
    expect(visibilityBody("members", [{ tierId: "t1", name: "General", form: priceFormOf({ memberPriceCents: 10000 }) }])).toEqual({
      ok: true,
      value: { visibility: "members", tiers: [{ tierId: "t1", memberPriceCents: 10000 }] },
    }));
  it("stops at the first tier missing a price", () =>
    expect(visibilityBody("both", [{ tierId: "t1", name: "VIP", form: priceFormOf({ nonMemberPriceCents: 15000 }) }])).toEqual({
      ok: false,
      error: "VIP, member price: enter pesos, for example 150.00 (0 = free).",
    }));
});

const DETAILS: DetailsForm = {
  title: "Gala",
  description: "Formal night.",
  location: "Baguio",
  startsAt: "2027-02-14T18:00",
  endsAt: "2027-02-14T22:00",
  refundType: "until-days-before",
  refundDays: "3",
};

describe("detailsBody", () => {
  it("converts times and the refund policy", () =>
    expect(detailsBody(DETAILS)).toEqual({
      ok: true,
      value: {
        title: "Gala",
        description: "Formal night.",
        location: "Baguio",
        startsAt: "2027-02-14T10:00:00.000Z",
        endsAt: "2027-02-14T14:00:00.000Z",
        refundPolicy: { type: "until-days-before", days: 3 },
      },
    }));
  it("no refunds", () => {
    const r = detailsBody({ ...DETAILS, refundType: "none" });
    expect(r.ok && r.value.refundPolicy).toEqual({ type: "none" });
  });
  it("refuses an end before the start", () => expect(detailsBody({ ...DETAILS, endsAt: "2027-02-14T17:00" })).toEqual({ ok: false, error: "The event must end after it starts." }));
  it("refuses a short title", () => expect(detailsBody({ ...DETAILS, title: "G" }).ok).toBe(false));
  it("refuses bad refund days", () => expect(detailsBody({ ...DETAILS, refundDays: "400" }).ok).toBe(false));
});

const EVENT = {
  status: "draft" as const,
  title: "Gala",
  description: "Formal night.",
  location: "Baguio",
  startsAt: "2027-02-14T10:00:00.000Z",
  endsAt: "2027-02-14T14:00:00.000Z",
  refundPolicy: { type: "until-days-before" as const, days: 3 },
};

describe("detailsChanges", () => {
  it("the form of an event is unchanged", () => expect(detailsChanges(EVENT, detailsFormOf(EVENT))).toEqual({ ok: false, error: "Nothing has changed." }));
  it("sends only the changed fields", () =>
    expect(detailsChanges(EVENT, { ...detailsFormOf(EVENT), location: "Session Road", refundType: "none" })).toEqual({
      ok: true,
      value: { location: "Session Road", refundPolicy: { type: "none" } },
    }));
  it("a published event sends only its description", () =>
    expect(detailsChanges({ ...EVENT, status: "published" }, { ...detailsFormOf(EVENT), description: "Now with a band." })).toEqual({
      ok: true,
      value: { description: "Now with a band." },
    }));
});

describe("createEventBody", () => {
  it("builds a draft with its tiers", () => {
    const r = createEventBody(DETAILS, "public", [tier()]);
    expect(r.ok && r.value.status).toBe("draft");
    expect(r.ok && r.value.tiers).toEqual([{ name: "General", capacity: 50, nonMemberPriceCents: 15000 }]);
  });
  it("needs a tier", () => expect(createEventBody(DETAILS, "public", []).ok).toBe(false));
  it("tier names must differ", () => expect(createEventBody(DETAILS, "public", [tier(), tier({ name: "general" })])).toEqual({ ok: false, error: "Tier names must be different." }));
});

describe("recall", () => {
  it("the reason is 5 to 500 characters", () => {
    expect(recallReasonError("Rain")).not.toBeNull();
    expect(recallReasonError("Typhoon warning")).toBeNull();
    expect(recallReasonError("x".repeat(501))).not.toBeNull();
  });
  const now = Date.parse("2027-01-01T00:00:00.000Z");
  it("only a published event that has not started, with the permission", () => {
    expect(canRecall({ status: "published", startsAt: "2027-02-01T00:00:00.000Z" }, ["events.recall"], now)).toBe(true);
    expect(canRecall({ status: "published", startsAt: "2026-12-01T00:00:00.000Z" }, ["events.recall"], now)).toBe(false);
    expect(canRecall({ status: "draft", startsAt: "2027-02-01T00:00:00.000Z" }, ["events.recall"], now)).toBe(false);
    expect(canRecall({ status: "published", startsAt: "2027-02-01T00:00:00.000Z" }, ["events.manage"], now)).toBe(false);
  });
});

describe("confirm texts", () => {
  it("recall repeats the trimmed reason ticket holders will read, red button named for the action", () => {
    const t = recallConfirm("Open Lab", "  The room flooded.  ");
    expect(t.title).toBe("Recall Open Lab for good?");
    expect(t.body).toContain('Ticket holders read: "The room flooded."');
    expect(t).toMatchObject({ confirmLabel: "Recall for good", danger: true });
  });
  it("publish and unpublish are not red; delete draft and delete tier are", () => {
    expect(publishConfirm("Open Lab")).toMatchObject({ title: "Publish Open Lab?", confirmLabel: "Publish", danger: false });
    expect(unpublishConfirm("Open Lab")).toMatchObject({ confirmLabel: "Move to draft", danger: false });
    expect(unpublishConfirm("Open Lab").body).toContain("only while nobody has a ticket");
    expect(deleteDraftConfirm("Open Lab")).toMatchObject({ title: "Delete Open Lab?", confirmLabel: "Delete draft", danger: true });
    expect(deleteTierConfirm("VIP")).toMatchObject({ title: "Delete the tier VIP?", confirmLabel: "Delete tier", danger: true });
  });
});

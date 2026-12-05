import { describe, expect, it } from "vitest";
import { bellBadge, bellLabel, noteLink } from "../src/lib/notifications";

describe("bellBadge", () => {
  it("nothing unread shows no number", () => {
    expect(bellBadge(0, false)).toBeNull();
    expect(bellBadge(0, true)).toBeNull();
  });
  it("shows the unread count", () => expect(bellBadge(3, false)).toBe("3"));
  it("older notes do not matter while the window is not all unread", () => expect(bellBadge(12, true)).toBe("12"));
  it("a full window of unread with older notes is 50+", () => expect(bellBadge(50, true)).toBe("50+"));
  it("exactly 50 unread and nothing older is 50", () => expect(bellBadge(50, false)).toBe("50"));
});

describe("bellLabel", () => {
  it("names the unread count", () => expect(bellLabel("3")).toBe("Notifications, 3 unread"));
  it("plain when nothing is unread", () => expect(bellLabel(null)).toBe("Notifications"));
});

describe("noteLink", () => {
  it("an event note opens the event", () => expect(noteLink({ eventId: "e1" })).toBe("/events/e1"));
  it("the event id is escaped", () => expect(noteLink({ eventId: "a/b" })).toBe("/events/a%2Fb"));
  it("a membership note opens the organizations page", () => expect(noteLink({ orgId: "o1" })).toBe("/orgs"));
  it("the event wins when both are set", () => expect(noteLink({ eventId: "e1", orgId: "o1" })).toBe("/events/e1"));
  it("a note about nothing has no link", () => expect(noteLink({})).toBeNull());
});

import { describe, expect, it } from "vitest";
import { bottomTabOf, initialOf } from "../src/lib/nav";

describe("bottomTabOf", () => {
  it("lights Events for the feed and an event page", () => {
    expect(bottomTabOf("/")).toBe("events");
    expect(bottomTabOf("/events/e1")).toBe("events");
  });

  it("lights Tickets and Inbox for their pages", () => {
    expect(bottomTabOf("/tickets")).toBe("tickets");
    expect(bottomTabOf("/inbox")).toBe("inbox");
  });

  it("lights Me for every page reached from the Me page, including deeper ones", () => {
    for (const path of ["/me", "/payments", "/orgs", "/orgs/o1", "/orgs/o1/events/new", "/scan", "/scan/e1", "/admin"]) {
      expect(bottomTabOf(path)).toBe("me");
    }
  });

  it("does not light a tab for a page that only starts with the same letters", () => {
    expect(bottomTabOf("/eventsx")).toBeNull();
    expect(bottomTabOf("/organizations")).toBeNull();
    expect(bottomTabOf("/nope")).toBeNull();
  });
});

describe("initialOf", () => {
  it("takes the first letter of the email, upper case", () => {
    expect(initialOf("dan@example.com")).toBe("D");
    expect(initialOf("  ella@example.com")).toBe("E");
  });

  it("shows ? while the email is unknown", () => {
    expect(initialOf("")).toBe("?");
  });
});

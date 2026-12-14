import { describe, expect, it } from "vitest";
import { bottomTabOf, initialOf, pageTitle, scrollsToTop } from "../src/lib/nav";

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

describe("pageTitle", () => {
  it("puts the page name before the app name", () => {
    expect(pageTitle("My tickets")).toBe("My tickets \u00B7 Org Events");
    expect(pageTitle("  Open Lab ")).toBe("Open Lab \u00B7 Org Events");
  });

  it("gives the app name alone for a missing or blank name", () => {
    expect(pageTitle()).toBe("Org Events");
    expect(pageTitle(null)).toBe("Org Events");
    expect(pageTitle("   ")).toBe("Org Events");
  });
});

describe("scrollsToTop", () => {
  it("starts a new page at the top after a link or a replace", () => {
    expect(scrollsToTop("/", "/events/e1", "PUSH")).toBe(true);
    expect(scrollsToTop("/orgs/new", "/orgs/o1/events/e1/edit", "REPLACE")).toBe(true);
  });

  it("keeps the place on back and forward", () => {
    expect(scrollsToTop("/events/e1", "/", "POP")).toBe(false);
  });

  it("keeps the place when only the query changes, such as an org tab", () => {
    expect(scrollsToTop("/orgs/o1", "/orgs/o1", "REPLACE")).toBe(false);
    expect(scrollsToTop("/orgs/o1", "/orgs/o1", "PUSH")).toBe(false);
  });
});

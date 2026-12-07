import { describe, expect, it } from "vitest";
import { applicationWindow } from "../../../src/lib/membership/application-window";

const NOW = "2030-06-15T00:00:00.000Z";

describe("applicationWindow", () => {
  it("no dates (or null dates) = always open", () => {
    expect(applicationWindow({}, NOW)).toBe("open");
    expect(applicationWindow({ applicationsOpenAt: null, applicationsCloseAt: null }, NOW)).toBe("open");
  });
  it("before the open date = not-open-yet", () => {
    expect(applicationWindow({ applicationsOpenAt: "2030-07-01T00:00:00.000Z" }, NOW)).toBe("not-open-yet");
  });
  it("exactly at the open date = open", () => {
    expect(applicationWindow({ applicationsOpenAt: NOW }, NOW)).toBe("open");
  });
  it("at or after the close date = closed", () => {
    expect(applicationWindow({ applicationsCloseAt: NOW }, NOW)).toBe("closed");
    expect(applicationWindow({ applicationsCloseAt: "2030-01-01T00:00:00.000Z" }, NOW)).toBe("closed");
  });
  it("before the close date = open", () => {
    expect(applicationWindow({ applicationsOpenAt: "2030-01-01T00:00:00.000Z", applicationsCloseAt: "2030-12-31T00:00:00.000Z" }, NOW)).toBe("open");
  });
  it("inconsistent dates: not-open-yet wins", () => {
    expect(applicationWindow({ applicationsOpenAt: "2030-09-01T00:00:00.000Z", applicationsCloseAt: "2030-01-01T00:00:00.000Z" }, NOW)).toBe("not-open-yet");
  });
});
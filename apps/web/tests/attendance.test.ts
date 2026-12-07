import { describe, expect, it } from "vitest";
import { canSeeAttendance, checkedInText, claimedText, heldText, holderBadge } from "../src/lib/attendance";

describe("canSeeAttendance", () => {
  it("only with dashboard.view (the Director's list has every permission)", () => {
    expect(canSeeAttendance(["events.manage", "dashboard.view"])).toBe(true);
    expect(canSeeAttendance(["events.manage", "events.checkin"])).toBe(false);
    expect(canSeeAttendance([])).toBe(false);
  });
});

describe("the counts", () => {
  it("Open Lab: 12 of 30 claimed, 9 of 12 checked in, 2 on hold", () => {
    const c = { capacity: 30, sold: 12, held: 2, checkedIn: 9 };
    expect(claimedText(c)).toBe("12 of 30 claimed");
    expect(checkedInText(c)).toBe("9 of 12 checked in (75%)");
    expect(heldText(c)).toBe("2 held, waiting for payment");
  });

  it("before the first ticket: nobody to check in, no hold line", () => {
    const c = { capacity: 30, sold: 0, held: 0, checkedIn: 0 };
    expect(checkedInText(c)).toBe("Nobody to check in yet");
    expect(heldText(c)).toBeNull();
  });

  it("the percentage is rounded: 1 of 3 is 33%", () => {
    expect(checkedInText({ sold: 3, checkedIn: 1 })).toBe("1 of 3 checked in (33%)");
  });
});

describe("holderBadge", () => {
  it("checked in shows the Philippine time; the other statuses in words", () => {
    // 10:02 UTC is 6:02 PM in Manila.
    expect(holderBadge({ status: "confirmed", checkedInAt: "2030-01-01T10:02:00.000Z" })).toEqual({ label: "Checked in Jan 1, 2030, 6:02 PM PHT", tone: "success" });
    expect(holderBadge({ status: "confirmed", checkedInAt: null })).toEqual({ label: "Not checked in", tone: "neutral" });
    expect(holderBadge({ status: "refund_pending", checkedInAt: null })).toEqual({ label: "Refund pending", tone: "warning" });
    expect(holderBadge({ status: "refunded", checkedInAt: null })).toEqual({ label: "Refunded", tone: "neutral" });
    expect(holderBadge({ status: "cancelled", checkedInAt: null })).toEqual({ label: "Cancelled", tone: "neutral" });
  });
});

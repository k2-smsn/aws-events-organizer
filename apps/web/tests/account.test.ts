import { describe, expect, it, vi } from "vitest";
import { ApiError } from "../src/api/client";

// ApiError lives in the API client, which reads the VITE_* settings on import: CI has no .env.local.
vi.mock("../src/config", () => ({ config: { apiUrl: "https://api.test" } }));
import type { DeleteAccountResult } from "../src/api/types";
import { deleteAccountConfirm, deleteUserConfirm, deleteUserResultText, deletionProblem } from "../src/lib/account";

describe("the confirm texts", () => {
  it("the student's: red, says what goes, what stays and that it cannot be undone", () => {
    expect(deleteAccountConfirm).toMatchObject({ title: "Delete your account?", confirmLabel: "Delete my account", danger: true });
    for (const part of ["given back", "keeps its spot sold", "memberships end", "Deleted user", "cannot be undone"]) expect(deleteAccountConfirm.body).toContain(part);
  });

  it("the admin's names the email", () => {
    const text = deleteUserConfirm("gio@example.com");
    expect(text).toMatchObject({ title: "Delete gio@example.com?", confirmLabel: "Delete user", danger: true });
    expect(text.body).toContain("cannot be undone");
  });
});

describe("deletionProblem", () => {
  const reasons = ["This is a shared demo account, so it cannot be deleted.", "A refund of PHP 150.00 is still on its way. Try again once it has arrived."];

  it("a refusal lists every reason under a heading", () => {
    const err = new ApiError(409, reasons[0], { error: reasons[0], reasons });
    expect(deletionProblem(err, "Your")).toEqual({ heading: "Your account can't be deleted yet:", lines: reasons });
    expect(deletionProblem(err, "This").heading).toBe("This account can't be deleted yet:");
  });

  it("any other error is its one line, no heading", () => {
    expect(deletionProblem(new ApiError(404, "No user with that email", { error: "No user with that email" }), "This")).toEqual({ heading: null, lines: ["No user with that email"] });
    expect(deletionProblem(new ApiError(409, "Something changed", { error: "Something changed" }), "Your")).toEqual({ heading: null, lines: ["Something changed"] });
    expect(deletionProblem(new TypeError("Failed to fetch"), "Your")).toEqual({ heading: null, lines: ["Failed to fetch"] });
  });

  it("an empty or odd reasons list falls back to the message", () => {
    expect(deletionProblem(new ApiError(409, "No", { error: "No", reasons: [] }), "Your").lines).toEqual(["No"]);
    expect(deletionProblem(new ApiError(409, "No", { error: "No", reasons: [1] }), "Your").lines).toEqual(["No"]);
    expect(deletionProblem(null, "Your").lines).toEqual(["Something went wrong. Please try again."]);
  });
});

describe("deleteUserResultText", () => {
  const result = (over: Partial<DeleteAccountResult> = {}): DeleteAccountResult => ({
    userId: "u1",
    deleted: true,
    ticketsReleased: 0,
    ticketsCancelled: 0,
    ticketsDeleted: 0,
    membershipsDeleted: 0,
    itemsDeleted: 0,
    ...over,
  });

  it("names only what happened, singular and plural", () => {
    expect(deleteUserResultText("gio@example.com", result({ ticketsReleased: 1, ticketsCancelled: 1, ticketsDeleted: 2, membershipsDeleted: 2 }))).toBe(
      "gio@example.com was deleted: 1 hold released, 1 free ticket given back, 2 other tickets deleted, 2 memberships ended."
    );
    expect(deleteUserResultText("gio@example.com", result({ ticketsCancelled: 2, membershipsDeleted: 1, itemsDeleted: 5 }))).toBe(
      "gio@example.com was deleted: 2 free tickets given back, 1 membership ended."
    );
  });

  it("nothing to undo: says so", () => {
    expect(deleteUserResultText("gio@example.com", result({ itemsDeleted: 3 }))).toBe("gio@example.com was deleted. They had no tickets or memberships.");
  });
});

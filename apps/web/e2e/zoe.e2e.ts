import { expect, test } from "@playwright/test";
import { authFile, IDS } from "./stack";

// Every student step that changes data is done by Zoe, the throwaway student made for this run in global-setup, so visitors
// on the demo accounts never get in the way. In order: she gets a free ticket, cancels it, then deletes her own account, which
// also removes her from Cognito. global-teardown only cleans up if a part failed before that.
test.describe.configure({ mode: "serial" });
test.use({ storageState: authFile("zoe") });

const WORKSHOP = "Intro to Web Development";

test("Zoe gets a free ticket to the workshop", async ({ page }) => {
  await page.goto(`/events/${IDS.workshop}`);
  await expect(page.getByRole("heading", { level: 1, name: WORKSHOP })).toBeVisible();
  await page.getByRole("button", { name: "Get ticket" }).click();
  await expect(page.getByText("Your ticket", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Free ticket")).toBeVisible();
});

test("the ticket shows in My tickets and she cancels it there", async ({ page }) => {
  await page.goto("/tickets");
  const card = page.getByRole("listitem").filter({ has: page.getByRole("link", { name: WORKSHOP }) });
  // My tickets reads an index that can lag a moment behind the claim: press Refresh until the ticket is there.
  await expect(async () => {
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(card).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(card.getByText("Confirmed")).toBeVisible();

  await card.getByRole("button", { name: "Cancel ticket" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Cancel your ticket?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel ticket" }).click();
  await expect(dialog).toBeHidden();

  // The event page is read consistently: the ticket is cancelled and a new one can be had again.
  await page.goto(`/events/${IDS.workshop}`);
  await expect(page.getByText(/^Your ticket was cancelled/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Get ticket" })).toBeVisible();
});

test("Zoe deletes her account and is signed out with a notice", async ({ page }) => {
  await page.goto("/me");
  await page.getByRole("button", { name: "Delete account" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Delete your account?" })).toBeVisible();
  await dialog.getByRole("button", { name: "Delete my account" }).click();

  await expect(page.getByText("Your account was deleted.")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
});

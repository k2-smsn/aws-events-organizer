import { expect, test } from "@playwright/test";
import { authFile } from "./stack";

// The phone layout and light/dark, as Dan. Only this browser's own storage changes (the theme choice), never the API.
test.use({ storageState: authFile("dan") });

test.describe("on a phone (390 x 844)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("the bottom bar replaces the top links", async ({ page }) => {
    await page.goto("/");
    // Only the visible "Main" navigation counts: on a phone that is the bottom bar. Inbox may carry the unread count ("4Inbox")
    // and Me the account's initial ("SMe"), so only the end of each text is fixed.
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText([/^Events$/, /^Tickets$/, /Inbox$/, /Me$/]);
    await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Me" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Me" })).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Me" })).toHaveAttribute("aria-current", "page");
  });
});

test.describe("light and dark", () => {
  test("System follows the device setting", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto("/");
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);
  });

  test("choosing Dark on the Me page sticks after a reload", async ({ page }) => {
    await page.emulateMedia({ colorScheme: "light" });
    await page.goto("/me");
    await page.getByRole("main").getByRole("button", { name: "Dark" }).click();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
    await page.reload();
    await expect(page.locator("html")).toHaveClass(/\bdark\b/);
  });
});

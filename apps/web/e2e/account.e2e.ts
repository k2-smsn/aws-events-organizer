import { expect, test } from "@playwright/test";
import { authFile } from "./stack";

// Dan presses Delete account: the API refuses every demo account (Feature 43), so this is safe to run on the shared demo.
// He is asked first, then sees the refusal with its reason, and stays signed in.
test.describe("deleting a demo account", () => {
  test.use({ storageState: authFile("dan") });

  test("is refused with the demo reason", async ({ page }) => {
    await page.goto("/me");
    await page.getByRole("button", { name: "Delete account" }).click();

    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Delete your account?" })).toBeVisible();
    await dialog.getByRole("button", { name: "Delete my account" }).click();

    await expect(page.getByText("Your account can't be deleted yet:")).toBeVisible();
    await expect(page.getByText("This is a shared demo account, so it cannot be deleted.")).toBeVisible();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole("heading", { level: 1, name: "Me" })).toBeVisible();
  });
});

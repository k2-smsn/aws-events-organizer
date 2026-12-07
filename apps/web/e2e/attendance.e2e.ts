import { expect, test, type Page } from "@playwright/test";
import { authFile, IDS } from "./stack";

// The attendance dashboard on the event page: only officers with dashboard.view see it. Ben is the Coding Guild's Director
// with every permission, Carla's Events Officer role has no dashboard.view, and Dan is a plain member. Read only.
// The section is found by its heading, because the kit's Section is a plain section element.
const attendance = (page: Page) => page.locator("section").filter({ has: page.getByRole("heading", { name: "Attendance", exact: true }) });

// Visitors of the public demo may have claimed Open Lab tickets too, so only Dan's row and the shape of the counts are checked.

test.describe("ben on the Open Lab page", () => {
  test.use({ storageState: authFile("ben") });

  test("sees the counts and Dan among the ticket holders; Refresh asks again", async ({ page }) => {
    await page.goto(`/events/${IDS.openLab}`);
    const panel = attendance(page);
    await expect(panel.getByText(/^\d+ of 30 claimed$/)).toBeVisible();
    await expect(panel.getByText(/checked in \(\d+%\)$/)).toBeVisible();
    const dan = panel.getByRole("list", { name: "Ticket holders" }).getByRole("listitem").filter({ hasText: "Dan Lim" });
    await expect(dan).toContainText("General, Free");

    const answer = page.waitForResponse((r) => r.url().includes(`/events/${IDS.openLab}/attendance`) && r.status() === 200);
    await panel.getByRole("button", { name: "Refresh" }).click();
    await answer;
    await expect(dan).toBeVisible();
  });
});

for (const who of ["carla", "dan"] as const) {
  test.describe(`${who} on the Open Lab page`, () => {
    test.use({ storageState: authFile(who) });

    test("does not see the attendance dashboard", async ({ page }) => {
      // The section depends on the caller's memberships: wait for that answer (listened for BEFORE the page opens) and the
      // event itself before saying the section is absent.
      const memberships = page.waitForResponse((r) => r.url().endsWith("/me/memberships") && r.ok());
      await page.goto(`/events/${IDS.openLab}`);
      await memberships;
      await expect(page.getByRole("heading", { name: "Open Lab", level: 1 })).toBeVisible();
      await expect(page.getByRole("heading", { name: "Tickets" })).toBeVisible();
      await expect(attendance(page)).toHaveCount(0);
    });
  });
}

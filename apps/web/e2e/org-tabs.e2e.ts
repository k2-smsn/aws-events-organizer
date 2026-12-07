import { expect, test } from "@playwright/test";
import { authFile, IDS, type Persona } from "./stack";

// The Coding Guild's tabs per person (lib/org-page.ts orgTabs): Ben is its Director (everything), Carla its Events Officer
// (events.manage + events.checkin: Members and Money, no Settings or Roles), Dan a plain member, Ella still applying.
// Read-only: only the About tab is opened.

const EXPECTED: Record<Exclude<Persona, "admin">, string[]> = {
  ben: ["About", "Events", "Members", "Applications", "Activity", "Money", "Settings", "Roles"],
  carla: ["About", "Events", "Members", "Money"],
  dan: ["About", "Events", "Members"],
  ella: ["About", "Events"],
};

for (const [who, tabs] of Object.entries(EXPECTED) as [Persona, string[]][]) {
  test.describe(`${who} in the Coding Guild`, () => {
    test.use({ storageState: authFile(who) });

    test(`sees the tabs ${tabs.join(", ")}`, async ({ page }) => {
      await page.goto(`/orgs/${IDS.codingOrg}`);
      // toHaveText on the whole list waits until the membership has loaded and the list matches exactly, in order.
      await expect(page.getByRole("tab")).toHaveText(tabs);
    });
  });
}

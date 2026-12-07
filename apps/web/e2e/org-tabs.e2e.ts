import { expect, test } from "@playwright/test";
import { authFile, IDS, type Persona } from "./stack";

// The Coding Guild's tabs per person, see orgTabs in lib/org-page.ts. Ben is its Director with everything. Carla is its
// Events Officer with events.manage and events.checkin, so Members and Money but no Settings or Roles. Dan is a plain
// member, and Ella is still applying. Read only: only the About tab is opened.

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

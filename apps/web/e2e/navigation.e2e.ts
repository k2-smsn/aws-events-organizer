import { expect, test, type Page } from "@playwright/test";
import { authFile, IDS, type Persona } from "./stack";

// The top bar per person (wide screen): everyone has the four student links; Scan only for people who may check in at an org
// (Ben, Carla), Admin only for the admin. Read-only: nothing is changed.

const STUDENT_LINKS = ["Events", "My tickets", "Payments", "Organizations"];
const EXPECTED: Record<Persona, string[]> = {
  admin: [...STUDENT_LINKS, "Admin"],
  ben: [...STUDENT_LINKS, "Scan"],
  carla: [...STUDENT_LINKS, "Scan"],
  dan: STUDENT_LINKS,
  ella: STUDENT_LINKS,
};

// Opens the events feed and waits until both answers the links depend on (GET /me, GET /me/memberships) have arrived.
const openFeed = async (page: Page) => {
  const answered = (path: string) => page.waitForResponse((r) => new URL(r.url()).pathname === `/api${path}` && r.ok());
  await Promise.all([answered("/me"), answered("/me/memberships"), page.goto("/")]);
};

for (const [who, links] of Object.entries(EXPECTED) as [Persona, string[]][]) {
  test.describe(`${who}'s top bar`, () => {
    test.use({ storageState: authFile(who) });

    test(`shows ${links.join(", ")}`, async ({ page }) => {
      await openFeed(page);
      await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link")).toHaveText(links);
    });
  });
}

test.describe("the admin page", () => {
  test.describe("as the admin", () => {
    test.use({ storageState: authFile("admin") });
    test("opens with its sections", async ({ page }) => {
      await page.goto("/admin");
      await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toBeVisible();
    });
  });

  test.describe("as Dan", () => {
    test.use({ storageState: authFile("dan") });
    test("says it is for admins only", async ({ page }) => {
      await page.goto("/admin");
      await expect(page.getByText("This page is for admins only.")).toBeVisible();
      await expect(page.getByRole("heading", { level: 1, name: "Admin" })).toHaveCount(0);
    });
  });
});

test.describe("Dan's tickets", () => {
  test.use({ storageState: authFile("dan") });
  test("include the seeded Open Lab ticket", async ({ page }) => {
    // Open Lab starts an hour after each reset: before that it is under Upcoming, after that under Past.
    const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === "/api/me/tickets" && r.ok());
    await page.goto("/tickets");
    await loaded;
    const link = page.getByRole("link", { name: "Open Lab", exact: true });
    if ((await link.count()) === 0) await page.getByRole("button", { name: "Past" }).click();
    await expect(link).toHaveAttribute("href", `/events/${IDS.openLab}`);
  });
});

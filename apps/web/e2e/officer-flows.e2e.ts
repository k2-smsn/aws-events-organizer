import { expect, test, type Page } from "@playwright/test";
import { authFile, IDS, readThrowaway, ZOE_NAME } from "./stack";

// The officer side of the app, played against Zoe, the throwaway student, in order:
// Zoe applies to the Coding Guild and Ben approves her. Carla creates an event that starts within the hour, with one free
// tier, and publishes it. Zoe gets a ticket and keeps its signed code. Carla checks her in from the Scan page by pasting the
// code (headless Chrome has no camera), and a second try says the ticket was already used. Ben recalls the event.
// Clean-up: a used ticket blocks unpublishing and deleting, so the event is recalled instead and stays, recalled, until the
// next demo reset. Zoe's membership and ticket go when zoe.e2e.ts deletes her account, which runs after this file.
test.describe.configure({ mode: "serial" });

// Unique per run, so a recalled event left by an earlier run never gets in the way.
const TITLE = `E2E check-in ${Date.now()}`;
let eventId = "";
let ticketCode = "";

// A datetime-local value in Philippine time (UTC+8), the time the event form expects.
const phInput = (msFromNow: number) => new Date(Date.now() + msFromNow + 8 * 3_600_000).toISOString().slice(0, 16);

const dialogButton = (page: Page, name: string) => page.getByRole("dialog").getByRole("button", { name, exact: true });

test.describe("Zoe applies", () => {
  test.use({ storageState: authFile("zoe") });

  test("to the Coding Guild and waits for a decision", async ({ page }) => {
    await page.goto(`/orgs/${IDS.codingOrg}`);
    await page.getByRole("button", { name: "Apply to join" }).click();
    await expect(page.getByText("Application pending")).toBeVisible();
  });
});

test.describe("Ben reviews", () => {
  test.use({ storageState: authFile("ben") });

  test("approves Zoe on the Applications tab", async ({ page }) => {
    await page.goto(`/orgs/${IDS.codingOrg}?tab=applications`);
    const row = page.getByRole("listitem").filter({ hasText: readThrowaway().email });
    await expect(row).toContainText(ZOE_NAME);
    await row.getByRole("button", { name: "Approve" }).click();
    await expect(row).toBeHidden();
  });
});

test.describe("Zoe is a member", () => {
  test.use({ storageState: authFile("zoe") });

  test("and the org page says so", async ({ page }) => {
    await page.goto(`/orgs/${IDS.codingOrg}`);
    await expect(page.getByText("Member", { exact: true })).toBeVisible();
  });
});

test.describe("Carla creates an event", () => {
  test.use({ storageState: authFile("carla") });

  test("saves a draft with one free tier and publishes it", async ({ page }) => {
    await page.goto(`/orgs/${IDS.codingOrg}/events/new`);
    await page.getByLabel("Title").fill(TITLE);
    await page.getByLabel("Location").fill("Room 101");
    await page.getByLabel("Starts (PHT)").fill(phInput(60 * 60_000));
    await page.getByLabel("Ends (PHT)").fill(phInput(2 * 60 * 60_000));
    await page.getByLabel("Capacity").fill("5");
    await page.getByLabel("Price (PHP)").fill("0");
    await page.getByRole("button", { name: "Save as draft" }).click();

    // Saving opens the editor of the new draft.
    await expect(page).toHaveURL(/\/events\/[^/]+\/edit$/);
    eventId = /\/events\/([^/]+)\/edit$/.exec(page.url())![1];
    await expect(page.getByRole("button", { name: "Delete draft" })).toBeVisible();

    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: `Publish ${TITLE}?` })).toBeVisible();
    await dialogButton(page, "Publish").click();
    // A published event offers Unpublish where the draft offered Publish.
    await expect(page.getByRole("button", { name: "Unpublish" })).toBeVisible();
  });
});

test.describe("Zoe gets a ticket", () => {
  test.use({ storageState: authFile("zoe") });

  test("to the new event and is shown her QR code", async ({ page }) => {
    await page.goto(`/events/${eventId}`);
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
    // The page draws the QR code from the signed text the API sends: keep it for the check-in.
    const code = page.waitForResponse((r) => r.url().endsWith(`/events/${eventId}/tickets/qr`) && r.ok());
    await page.getByRole("button", { name: "Get ticket" }).click();
    ticketCode = ((await (await code).json()) as { code: string }).code;
    await expect(page.getByText("Show this code at the door.", { exact: false })).toBeVisible();
  });
});

test.describe("Carla checks Zoe in", () => {
  test.use({ storageState: authFile("carla") });

  test("from the Scan page; the same code a second time is refused", async ({ page }) => {
    // Two server answers, a 3.5 second wait and, on the dev server, the first build of the officer pages: more than the
    // usual 30 seconds.
    test.slow();
    // The picker lists the events open for check-in from an index that can lag a moment behind the publish.
    await page.goto("/scan");
    const pick = page.getByRole("link").filter({ has: page.getByRole("heading", { name: TITLE }) });
    await expect(async () => {
      await page.reload();
      await expect(pick).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 45_000 });
    await pick.click();
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();

    await page.getByText("Paste a code instead").click();
    const pasted = page.getByPlaceholder("v1....");

    await pasted.fill(ticketCode);
    await page.getByRole("button", { name: "Check in" }).click();
    // The result covers the camera until Scan next. (The toast area is a second live region, so match the words.)
    await expect(page.getByText("Checked in", { exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Scan next" }).click();
    // For 3 seconds after Scan next the page ignores the code it just showed (REPEAT_IGNORE_MS in src/lib/scan.ts), so the
    // camera never turns the green result red. Only a later scan of the same code reaches the server.
    await page.waitForTimeout(3_500);
    await pasted.fill(ticketCode);
    await page.getByRole("button", { name: "Check in" }).click();
    await expect(page.getByText("Already used", { exact: true })).toBeVisible();
  });
});

test.describe("Ben recalls the event", () => {
  test.use({ storageState: authFile("ben") });

  test("with a reason, after confirming", async ({ page }) => {
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Recall event" }).click();
    await page.getByLabel("Reason (5 to 500 characters)").fill("End-to-end test clean-up");
    await page.getByRole("button", { name: "Recall for good" }).click();
    await expect(page.getByRole("dialog").getByRole("heading", { name: `Recall ${TITLE} for good?` })).toBeVisible();
    await dialogButton(page, "Recall for good").click();
    await expect(page.getByText("This event was recalled by the organizers.")).toBeVisible();
  });
});

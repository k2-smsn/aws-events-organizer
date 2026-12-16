import { expect, test } from "@playwright/test";
import { authFile, IDS } from "./stack";

// A ticket stays under Upcoming on My tickets while its event runs, and moves to Past only when the event ends.
// The API sells no ticket for an event that has started, so Carla publishes an event that starts about two minutes from
// now, Zoe gets a ticket before the start, and the test waits for the start before looking at My tickets.
// Clean-up: a started event can no longer be recalled or unpublished. It ends ten minutes after its start, has left every
// event list by then, and goes at the next demo reset. Zoe's ticket goes when zoe.e2e.ts deletes her account.
test.describe.configure({ mode: "serial" });

const TITLE = `E2E running ${Date.now()}`;
// A datetime-local value in Philippine time (UTC+8), cut to the minute, the time the event form expects.
const phInput = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 16);
// At least 90 seconds ahead after the cut, so Zoe has time to get her ticket before the start.
const START = phInput(Date.now() + 150_000);
const startMs = Date.parse(`${START}:00+08:00`);
let eventId = "";

test.describe("Carla publishes an event that starts in two minutes", () => {
  test.use({ storageState: authFile("carla") });

  test("with one free tier", async ({ page }) => {
    await page.goto(`/orgs/${IDS.codingOrg}/events/new`);
    await page.getByLabel("Title").fill(TITLE);
    await page.getByLabel("Location").fill("Room 101");
    await page.getByLabel("Starts (PHT)").fill(START);
    await page.getByLabel("Ends (PHT)").fill(phInput(startMs + 10 * 60_000));
    await page.getByLabel("Capacity").fill("5");
    await page.getByLabel("Price (PHP)").fill("0");
    await page.getByRole("button", { name: "Save as draft" }).click();
    await expect(page).toHaveURL(/\/events\/[^/]+\/edit$/);
    eventId = /\/events\/([^/]+)\/edit$/.exec(page.url())![1];

    await page.getByRole("button", { name: "Publish", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Publish", exact: true }).click();
    await expect(page.getByRole("button", { name: "Unpublish" })).toBeVisible();
  });
});

test.describe("Zoe", () => {
  test.use({ storageState: authFile("zoe") });

  test("gets a ticket before the start", async ({ page }) => {
    await page.goto(`/events/${eventId}`);
    await page.getByRole("button", { name: "Get ticket" }).click();
    await expect(page.getByText("Show this code at the door.", { exact: false })).toBeVisible();
  });

  test("still finds it under Upcoming once the event has started", async ({ page }) => {
    test.setTimeout(4 * 60_000);
    const wait = startMs + 5_000 - Date.now();
    if (wait > 0) await page.waitForTimeout(wait);
    expect(Date.now()).toBeGreaterThan(startMs);

    await page.goto("/tickets");
    const link = page.getByRole("link", { name: TITLE, exact: true });
    await expect(link).toBeVisible();
    const card = page.getByRole("listitem").filter({ has: link });
    await expect(card.getByRole("link", { name: "Show QR code" })).toBeVisible();
  });
});

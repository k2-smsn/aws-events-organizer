import { expect, test } from "@playwright/test";
import { authFile, demoPassword, IDS, PERSONAS } from "./stack";

// The small helps around the pages: the password button, tab titles, share and calendar on an event, the full screen QR
// code, starting a new page at the top, and the warning before leaving an unsaved new event. Nothing is saved to the API.

test.describe("the sign-in form", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the eye button shows the password, and sending the form hides it again", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(page).toHaveTitle("Sign in · Org Events");
    const password = page.getByLabel("Password", { exact: true });
    await password.fill("not-the-password");
    await expect(password).toHaveAttribute("type", "password");

    await page.getByRole("button", { name: "Show password" }).click();
    await expect(password).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: "Hide password" }).click();
    await expect(password).toHaveAttribute("type", "password");

    // An address that has no account: Cognito refuses it, and the password is dots again.
    await page.getByRole("button", { name: "Show password" }).click();
    await page.getByLabel("Email").fill(`nobody-${Date.now()}@example.com`);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(password).toHaveAttribute("type", "password");
  });

  test("tapping a demo account fills its email and password, and Enter signs in", async ({ page }) => {
    await page.goto("/sign-in");
    await expect(page.getByText(`the password ${demoPassword()}`)).toBeVisible();
    await page.getByRole("button", { name: /^Ben, Director/ }).click();
    await expect(page.getByLabel("Email")).toHaveValue(PERSONAS.ben);
    await expect(page.getByLabel("Password", { exact: true })).toHaveValue(demoPassword());
    await expect(page.getByRole("button", { name: "Sign in", exact: true })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/$/);
  });
});

test.describe("as Dan", () => {
  test.use({ storageState: authFile("dan") });

  test("each page names the browser tab", async ({ page }) => {
    await page.goto("/tickets");
    await expect(page).toHaveTitle("My tickets · Org Events");
    await page.goto(`/events/${IDS.openLab}`);
    await expect(page).toHaveTitle("Open Lab · Org Events");
  });

  test("an event can be shared and added to a calendar", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    // A computer without a share sheet copies the link instead. Desktop Chrome may have one, so it is taken away here.
    await page.addInitScript("Object.defineProperty(Navigator.prototype, 'share', { value: undefined, configurable: true })");
    await page.goto(`/events/${IDS.openLab}`);

    const actions = page.getByRole("group", { name: "Event actions" });
    await actions.getByRole("button", { name: "Share" }).click();
    await expect(page.getByText("Link copied.")).toBeVisible();
    expect(await page.evaluate("navigator.clipboard.readText()")).toBe(new URL(`/events/${IDS.openLab}`, page.url()).toString());

    const google = new URL((await actions.getByRole("link", { name: "Google Calendar" }).getAttribute("href")) ?? "");
    expect(google.hostname).toBe("calendar.google.com");
    expect(google.searchParams.get("text")).toBe("Open Lab");

    const [download] = await Promise.all([page.waitForEvent("download"), actions.getByRole("button", { name: "Download .ics" }).click()]);
    expect(download.suggestedFilename()).toBe("open-lab.ics");
  });

  test("the ticket's QR code opens full screen and closes with Escape", async ({ page }) => {
    await page.goto(`/events/${IDS.openLab}`);
    await page.getByRole("button", { name: "Show full screen" }).click();
    const full = page.getByRole("dialog", { name: "Your ticket QR code, full screen" });
    await expect(full).toBeVisible();
    await expect(full.locator("svg").first()).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(full).toBeHidden();
  });

  test("a page opened from a link starts at the top", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 400 });
    await page.goto("/");
    const card = page.getByRole("main").getByRole("link", { name: /Photo Walk at Burnham Park/ });
    await expect(card).toBeVisible();
    await page.evaluate("window.scrollTo(0, document.body.scrollHeight)");
    await expect.poll(() => page.evaluate("window.scrollY")).toBeGreaterThan(0);
    await card.click();
    await expect(page.getByRole("heading", { level: 1, name: "Photo Walk at Burnham Park" })).toBeVisible();
    expect(await page.evaluate("window.scrollY")).toBe(0);
  });
});

test.describe("as Ben", () => {
  test.use({ storageState: authFile("ben") });

  test("a new event with typing in it asks before the tab is reloaded", async ({ page }) => {
    await page.goto(`/orgs/${IDS.codingOrg}/events/new`);
    await expect(page).toHaveTitle("New event · Org Events");
    // Chrome asks before leaving only after a real action on the page, so the title is clicked and typed, not filled.
    await page.getByLabel("Title").click();
    await page.getByLabel("Title").pressSequentially("Unsaved test event");
    const asked = page.waitForEvent("dialog");
    // Staying on the page means the reload never finishes, so its promise is let go.
    page.reload().catch(() => undefined);
    const dialog = await asked;
    expect(dialog.type()).toBe("beforeunload");
    await dialog.dismiss(); // stay on the page
    await expect(page.getByLabel("Title")).toHaveValue("Unsaved test event");
  });
});

import { expect, test, type Page } from "@playwright/test";
import { crc32, deflateSync } from "node:zlib";
import { authFile, IDS } from "./stack";

// The protections around the pages: the API under the site's own address, the favicon, and on the live site the
// security headers and the Content-Security-Policy. The local dev server sends no security headers, so those checks run
// against the live site only. Only the image upload saves anything: a draft event that the test deletes again, which also
// deletes its cover file.

// Records every Content-Security-Policy refusal on the page, from before the app's first script runs.
type PolicyEvent = { violatedDirective: string; blockedURI: string };
type PolicyPage = { cspRefusals: string[]; addEventListener: (type: string, listener: (e: PolicyEvent) => void) => void };

const watchPolicy = async (page: Page) => {
  await page.addInitScript(() => {
    const win = globalThis as unknown as PolicyPage;
    win.cspRefusals = [];
    win.addEventListener("securitypolicyviolation", (e) => win.cspRefusals.push(`${e.violatedDirective} ${e.blockedURI}`));
  });
};
const refusalsOf = (page: Page) => page.evaluate(() => (globalThis as unknown as PolicyPage).cspRefusals);

// A plain teal PNG of the given size, built in memory. Its chunks are length, type, data and a CRC of type and data.
const tealPng = (width: number, height: number): Buffer => {
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const out = Buffer.alloc(body.length + 8);
    out.writeUInt32BE(data.length, 0);
    body.copy(out, 4);
    out.writeUInt32BE(crc32(body), body.length + 4);
    return out;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits per channel, RGB
  const row = Buffer.alloc(1 + width * 3); // a leading 0 means no filter on the row
  for (let x = 0; x < width; x++) row.set([46, 117, 104], 1 + x * 3);
  const pixels = deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  return Buffer.concat([signature, chunk("IHDR", header), chunk("IDAT", pixels), chunk("IEND", Buffer.alloc(0))]);
};

test.describe("as Dan", () => {
  test.use({ storageState: authFile("dan") });

  test("every API call goes to the site itself, and no page breaks the security policy", async ({ page, baseURL }) => {
    await watchPolicy(page);
    const site = new URL(baseURL!).origin;
    const elsewhere: string[] = [];
    page.on("request", (req) => {
      const url = new URL(req.url());
      if (url.hostname.includes("execute-api")) elsewhere.push(req.url());
    });
    const apiAnswers: number[] = [];
    page.on("response", (res) => {
      if (res.url().startsWith(`${site}/api/`)) apiAnswers.push(res.status());
    });

    await page.goto("/");
    await expect(page.getByRole("heading", { name: "Events" })).toBeVisible();
    await page.goto(`/events/${IDS.openLab}`);
    await expect(page.getByRole("heading", { name: /Open Lab/ })).toBeVisible();
    await page.goto("/tickets");
    await expect(page.getByRole("heading", { name: "My tickets" })).toBeVisible();
    await page.goto(`/orgs/${IDS.codingOrg}`);
    await expect(page.getByRole("heading", { name: /Coding Guild/ })).toBeVisible();

    expect(elsewhere).toEqual([]);
    expect(apiAnswers.length).toBeGreaterThan(0);
    expect(apiAnswers.every((s) => s < 400)).toBe(true);
    expect(await refusalsOf(page)).toEqual([]);
  });

  // CloudFront must never answer an API error with index.html, or the app would get a page where it expects JSON. An
  // event that does not exist gets the API's own JSON 404.
  test("an API 404 reaches the app unchanged", async ({ page }) => {
    const answer = page.waitForResponse((res) => res.url().includes("/api/events/00000000-0000-4000-8000-000000000000"));
    await page.goto("/events/00000000-0000-4000-8000-000000000000");
    const res = await answer;
    expect(res.status()).toBe(404);
    expect(res.headers()["content-type"]).toContain("application/json");
    expect(await res.json()).toEqual({ error: "Event not found" });
    // An answer about one signed-in person is never kept by the browser or a proxy.
    expect(res.headers()["cache-control"]).toBe("no-store");
  });

  test("an id that could never be real is refused before anything is read", async ({ page }) => {
    const answer = page.waitForResponse((res) => res.url().includes("/api/events/not%20an%20id"));
    await page.goto("/events/not%20an%20id");
    const res = await answer;
    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual({ error: "eventId: invalid" });
  });

  test("the page has a real favicon", async ({ page, request }) => {
    await page.goto("/");
    const href = await page.locator('link[rel="icon"]').getAttribute("href");
    expect(href).toBeTruthy();
    const icon = await request.get(href!);
    expect(icon.status()).toBe(200);
    expect(icon.headers()["content-type"]).toContain("image/svg+xml");
  });
});

test.describe("as Carla", () => {
  test.use({ storageState: authFile("carla") });

  // The upload goes from the browser straight to the media bucket, and the saved cover comes back from the media
  // distribution: the two outside addresses the security policy allows. The picture is wider than the cover limit, so
  // the browser also shrinks it on a canvas first.
  test("uploads an event cover within the security policy, then deletes the draft", async ({ page }) => {
    await watchPolicy(page);
    const title = `E2E cover ${Date.now()}`;
    const phInput = (msFromNow: number) => new Date(Date.now() + msFromNow + 8 * 3_600_000).toISOString().slice(0, 16);
    await page.goto(`/orgs/${IDS.codingOrg}/events/new`);
    await page.getByLabel("Title").fill(title);
    await page.getByLabel("Location").fill("Room 101");
    await page.getByLabel("Starts (PHT)").fill(phInput(7 * 24 * 3_600_000));
    await page.getByLabel("Ends (PHT)").fill(phInput(7 * 24 * 3_600_000 + 3_600_000));
    await page.getByLabel("Capacity").fill("5");
    await page.getByLabel("Price (PHP)").fill("0");
    await page.getByRole("button", { name: "Save as draft" }).click();
    await expect(page).toHaveURL(/\/events\/[^/]+\/edit$/);

    try {
      await page.locator('input[type="file"]').setInputFiles({ name: "cover.png", mimeType: "image/png", buffer: tealPng(3000, 1000) });
      const cover = page.locator('img[src*="/media/"]');
      await expect(cover).toBeVisible({ timeout: 20_000 });
      await expect.poll(() => cover.evaluate((img) => (img as unknown as { naturalWidth: number }).naturalWidth)).toBeGreaterThan(0);
      expect(await refusalsOf(page)).toEqual([]);
    } finally {
      await page.getByRole("button", { name: "Delete draft" }).click();
      await page.getByRole("dialog").getByRole("button", { name: "Delete draft", exact: true }).click();
      await expect(page).not.toHaveURL(/\/edit$/);
    }
  });
});

test.describe("without a sign-in", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test("the API under /api refuses a call with no token", async ({ request }) => {
    const res = await request.get("/api/me");
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ message: "Unauthorized" });
  });

  test("/favicon.ico is a real icon for browsers and tools that ask for it by name", async ({ request }) => {
    const res = await request.get("/favicon.ico");
    expect(res.status()).toBe(200);
    expect(res.headers()["content-type"]).toContain("icon");
  });
});

test.describe("the live site's headers", () => {
  test.use({ storageState: { cookies: [], origins: [] } });
  test.skip(({ baseURL }) => !!baseURL?.includes("localhost"), "the dev server sends no security headers");

  test("the app page carries the security headers and hides the storage server", async ({ request }) => {
    const headers = (await request.get("/")).headers();
    const csp = headers["content-security-policy"] ?? "";
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(headers["x-frame-options"]).toBe("DENY");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["strict-transport-security"]).toContain("max-age=");
    expect(headers["permissions-policy"]).toContain("camera=(self)");
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(headers["server"]).not.toBe("AmazonS3");
  });

  test("a deep link gets the app page, a missing file does not", async ({ request }) => {
    const deep = await request.get("/tickets");
    expect(deep.status()).toBe(200);
    expect(await deep.text()).toContain('id="root"');
    expect([403, 404]).toContain((await request.get("/no-such-file.txt")).status());
  });

  // The app reaches the API only under /api, so the built scripts carry no API Gateway address. The dev server serves
  // unbuilt modules, so only the live build is checked.
  test("the app's scripts do not reveal the API Gateway address", async ({ request }) => {
    const page = await (await request.get("/")).text();
    const scripts = [...page.matchAll(/(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThan(0);
    for (const path of scripts) expect(await (await request.get(path)).text()).not.toContain("execute-api");
  });
});

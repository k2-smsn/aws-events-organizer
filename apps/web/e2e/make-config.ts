import { defineConfig, devices } from "@playwright/test";
import { stackOutputs } from "./stack";

// The Playwright settings shared by both targets.
// local: the code on disk. Playwright starts the Vite dev server on http://localhost:5173 with the ids from
// `terraform output`, and stops it at the end. The dev server passes /api on to the API address in VITE_API_URL.
// live: the deployed site on CloudFront, run after scripts/deploy-web.ps1.
// Both talk to the same live API and data. One worker and no retries, because the API's throttle of 5 requests a second
// with a burst of 20 is shared with visitors, and a test that only sometimes passes would hide real bugs. Test files end
// in .e2e.ts, not .spec.ts, which Vitest would also pick up.
export const makeConfig = (target: "local" | "live") => {
  const stack = stackOutputs();
  const baseURL = target === "live" ? stack.webUrl : "http://localhost:5173";
  return defineConfig({
    testDir: "./e2e",
    outputDir: "./playwright/results",
    globalSetup: "./e2e/global-setup.ts",
    globalTeardown: "./e2e/global-teardown.ts",
    fullyParallel: false,
    workers: 1,
    retries: 0,
    timeout: 30_000,
    expect: { timeout: 10_000 },
    reporter: [["list"], ["html", { outputFolder: "./playwright/report", open: "never" }]],
    use: {
      baseURL,
      trace: "retain-on-failure",
      screenshot: "only-on-failure",
    },
    projects: [
      { name: "setup", testMatch: /auth\.setup\.ts/ },
      { name: "chromium", testMatch: /.*\.e2e\.ts/, use: { ...devices["Desktop Chrome"] }, dependencies: ["setup"] },
    ],
    webServer:
      target === "local"
        ? {
            command: "npm run dev",
            url: baseURL,
            // Never reuse a running dev server: it may have been started with stale ids from .env.local.
            reuseExistingServer: false,
            timeout: 60_000,
            env: {
              ...process.env,
              VITE_API_URL: stack.apiUrl,
              VITE_USER_POOL_ID: stack.userPoolId,
              VITE_APP_CLIENT_ID: stack.appClientId,
            },
          }
        : undefined,
  });
};

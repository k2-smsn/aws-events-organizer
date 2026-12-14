import { expect, test as setup, type Page } from "@playwright/test";
import { authFile, demoPassword, PERSONAS, readThrowaway, type Persona } from "./stack";

// Signs each person in ONCE through the real sign-in form and saves the browser's storage (Amplify keeps the Cognito tokens in
// localStorage). Every test then opens already signed in as the person it needs, so a run signs in 6 times, not once per test.

const signIn = async (page: Page, email: string, password: string) => {
  await page.goto("/sign-in");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // Signed in: the page moves on to the events feed.
  await expect(page.getByRole("heading", { level: 1, name: "Events" })).toBeVisible();
};

for (const who of Object.keys(PERSONAS) as Persona[]) {
  setup(`sign in as ${who}`, async ({ page }) => {
    await signIn(page, PERSONAS[who], demoPassword());
    await page.context().storageState({ path: authFile(who) });
  });
}

setup("sign in as zoe (throwaway student)", async ({ page }) => {
  const { email, password } = readThrowaway();
  await signIn(page, email, password);
  await page.context().storageState({ path: authFile("zoe") });
});

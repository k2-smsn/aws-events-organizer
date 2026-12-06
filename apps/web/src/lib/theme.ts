// ---- Light and dark mode (Step 13a) ----

// What a person picked. "system" (the default) follows the device's own light or dark setting.
export type ThemeChoice = "system" | "light" | "dark";
export type Theme = "light" | "dark";

export const THEME_CHOICES: ThemeChoice[] = ["system", "light", "dark"];

// The choice is kept on this device only (localStorage), never sent to the API. The script in index.html reads the same
// key before the page draws, so it must stay in step with this name (tests/theme.test.ts checks it).
export const THEME_KEY = "org-events-theme";

// Anything stored that is not "light" or "dark" (nothing, an old value, a typo) means "system".
export const parseThemeChoice = (stored: string | null): ThemeChoice => (stored === "light" || stored === "dark" ? stored : "system");

export const resolveTheme = (choice: ThemeChoice, systemDark: boolean): Theme => {
  if (choice !== "system") return choice;
  return systemDark ? "dark" : "light";
};

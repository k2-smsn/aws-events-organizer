import { describe, expect, it } from "vitest";
import html from "../index.html?raw";
import { parseThemeChoice, resolveTheme, THEME_KEY } from "../src/lib/theme";

describe("parseThemeChoice", () => {
  it("keeps light and dark", () => {
    expect(parseThemeChoice("light")).toBe("light");
    expect(parseThemeChoice("dark")).toBe("dark");
  });

  it("treats nothing stored, an unknown value or a wrong case as system", () => {
    expect(parseThemeChoice(null)).toBe("system");
    expect(parseThemeChoice("")).toBe("system");
    expect(parseThemeChoice("blue")).toBe("system");
    expect(parseThemeChoice("Dark")).toBe("system");
  });
});

describe("resolveTheme", () => {
  it("follows the device when the choice is system", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });

  it("lets a chosen mode win over the device", () => {
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("the script in index.html", () => {
  it("reads the same storage key as the app", () => {
    expect(html).toContain(`"${THEME_KEY}"`);
  });

  it("runs before the app's bundle, so the first paint has the right mode", () => {
    expect(html.indexOf(THEME_KEY)).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
  });
});

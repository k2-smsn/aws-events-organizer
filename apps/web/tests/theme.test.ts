import { describe, expect, it } from "vitest";
import html from "../index.html?raw";
import webTf from "../../../infra/envs/dev/core_web.tf?raw";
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

  // The live site's Content-Security-Policy allows this one inline script by its SHA-256 hash. A browser hashes the
  // script text after turning every CRLF into LF. When the script changes, the hash in core_web.tf must change with it,
  // or the browser refuses to run it and dark mode flashes white.
  it("is allowed by the hash in the site's Content-Security-Policy", async () => {
    const scripts = [...html.replace(/\r\n?/g, "\n").matchAll(/<script>([\s\S]*?)<\/script>/g)];
    expect(scripts).toHaveLength(1);
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scripts[0]![1]));
    const hash = btoa(String.fromCharCode(...new Uint8Array(digest)));
    expect(webTf).toContain(`'sha256-${hash}'`);
  });
});

import { useSyncExternalStore } from "react";
import { parseThemeChoice, resolveTheme, THEME_KEY, type ThemeChoice } from "./lib/theme";

// Keeps the dark class on the html element matching the person's choice and their device. index.html sets it once before
// the page draws. From then on this module updates it when the choice changes, here or in another tab, or when the device
// switches between light and dark, such as a phone at sunset while the choice is system.

const media = window.matchMedia("(prefers-color-scheme: dark)");
const listeners = new Set<() => void>();

// Private browsing or blocked storage throws: the app then simply follows the device.
const readChoice = (): ThemeChoice => {
  try {
    return parseThemeChoice(localStorage.getItem(THEME_KEY));
  } catch {
    return "system";
  }
};

const apply = () => {
  document.documentElement.classList.toggle("dark", resolveTheme(readChoice(), media.matches) === "dark");
};

const changed = () => {
  apply();
  listeners.forEach((listener) => listener());
};

// Called once from main.tsx.
export const startTheme = () => {
  media.addEventListener("change", apply);
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY) changed();
  });
};

export const setThemeChoice = (choice: ThemeChoice) => {
  try {
    if (choice === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, choice);
  } catch {
    // Storage is blocked: nothing can be saved, so the app keeps following the device.
  }
  changed();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useThemeChoice = (): ThemeChoice => useSyncExternalStore(subscribe, readChoice);

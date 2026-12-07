import { Monitor, Moon, Sun } from "lucide-react";
import type { ReactNode } from "react";
import { THEME_CHOICES, type ThemeChoice } from "../lib/theme";
import { setThemeChoice, useThemeChoice } from "../theme";
import { Segmented } from "./ui";

const NAMES: Record<ThemeChoice, string> = { system: "System", light: "Light", dark: "Dark" };
const ICONS: Record<ThemeChoice, ReactNode> = {
  system: <Monitor className="h-4 w-4" aria-hidden="true" />,
  light: <Sun className="h-4 w-4" aria-hidden="true" />,
  dark: <Moon className="h-4 w-4" aria-hidden="true" />,
};
const WITH_NAMES: Record<ThemeChoice, ReactNode> = {
  system: <>{ICONS.system}System</>,
  light: <>{ICONS.light}Light</>,
  dark: <>{ICONS.dark}Dark</>,
};

// System, Light or Dark. compact shows icons only, for the top bar on a wide screen. Otherwise icon and word, for the Me page.
export const ThemeSwitch = ({ compact = false }: { compact?: boolean }) => {
  const choice = useThemeChoice();
  return <Segmented options={THEME_CHOICES} labels={compact ? ICONS : WITH_NAMES} ariaLabels={compact ? NAMES : undefined} value={choice} onChange={setThemeChoice} />;
};

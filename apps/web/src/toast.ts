import { useSyncExternalStore } from "react";

// TOASTS
// A short message at the bottom of the screen that fades by itself, for an action that would otherwise finish without a
// word, such as a copied link or saved event details. One shows at a time: a newer message replaces an older one. It lives
// outside React, so a message survives the page part that asked for it being rebuilt, such as an editor section that
// starts again from the saved event.

export type Toast = { id: number; text: string };

const SHOW_MS = 4000;
let current: Toast | null = null;
let nextId = 1;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

const changed = () => listeners.forEach((listener) => listener());

export const dismissToast = () => {
  clearTimeout(timer);
  current = null;
  changed();
};

export const showToast = (text: string) => {
  clearTimeout(timer);
  current = { id: nextId++, text };
  timer = setTimeout(dismissToast, SHOW_MS);
  changed();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

export const useToast = (): Toast | null => useSyncExternalStore(subscribe, () => current);

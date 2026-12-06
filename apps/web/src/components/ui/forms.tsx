import type { ReactNode } from "react";

export const inputClass =
  "w-full min-h-11 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink shadow-sm placeholder:text-ink-muted focus:border-brand focus:outline-none focus:ring-1 focus:ring-brand";

// A form field: a label above its input, and an optional hint under it.
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block space-y-1">
    <span className="block text-sm font-medium text-ink">{label}</span>
    {children}
    {hint && <span className="block text-xs text-ink-muted">{hint}</span>}
  </label>
);

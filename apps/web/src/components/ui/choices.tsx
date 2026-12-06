import type { ReactNode } from "react";

// A row of joined buttons where exactly one is chosen (Upcoming / Past, an application filter, light or dark...).
// A label may be an icon: then give ariaLabels so a screen reader still says what each one is.
export const Segmented = <T extends string>({
  options,
  labels,
  ariaLabels,
  value,
  onChange,
}: {
  options: T[];
  labels: Record<T, ReactNode>;
  ariaLabels?: Record<T, string>;
  value: T;
  onChange: (v: T) => void;
}) => (
  <div className="inline-flex rounded-lg border border-line bg-subtle p-0.5 text-sm">
    {options.map((o) => (
      <button
        key={o}
        type="button"
        aria-pressed={value === o}
        aria-label={ariaLabels?.[o]}
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-md px-3 py-1 font-medium transition-colors ${value === o ? "bg-surface text-ink shadow-sm" : "text-ink-muted hover:text-ink"}`}
        onClick={() => onChange(o)}
      >
        {labels[o]}
      </button>
    ))}
  </div>
);

// The Upcoming / Past switch above an event list.
export const PastToggle = ({ past, onChange }: { past: boolean; onChange: (past: boolean) => void }) => (
  <Segmented options={["upcoming", "past"]} labels={{ upcoming: "Upcoming", past: "Past" }} value={past ? "past" : "upcoming"} onChange={(v) => onChange(v === "past")} />
);

// A row of tabs. The active one is underlined.
export const Tabs = <T extends string>({ tabs, labels, active, onChange }: { tabs: T[]; labels: Record<T, string>; active: T; onChange: (tab: T) => void }) => (
  <div className="flex gap-1 overflow-x-auto border-b border-line" role="tablist">
    {tabs.map((tab) => (
      <button
        key={tab}
        type="button"
        role="tab"
        aria-selected={tab === active}
        onClick={() => onChange(tab)}
        className={`-mb-px min-h-11 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${tab === active ? "border-brand text-brand" : "border-transparent text-ink-muted hover:text-ink"}`}
      >
        {labels[tab]}
      </button>
    ))}
  </div>
);

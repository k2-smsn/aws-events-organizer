import type { ReactNode } from "react";

// Small shared pieces (class strings and tiny components) so pages stay short.
export const inputClass =
  "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500";
export const primaryButton =
  "rounded-md bg-indigo-600 px-4 py-2 text-sm font-medium text-white shadow-sm hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50";
export const secondaryButton =
  "rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50";

export const Spinner = ({ label = "Loading..." }: { label?: string }) => (
  <p className="py-10 text-center text-sm text-slate-500" role="status">
    {label}
  </p>
);

export const ErrorBox = ({ children }: { children: ReactNode }) => (
  <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800" role="alert">
    {children}
  </div>
);

type Tone = "slate" | "indigo" | "amber" | "red" | "green";
const tones: Record<Tone, string> = {
  slate: "bg-slate-100 text-slate-700",
  indigo: "bg-indigo-100 text-indigo-800",
  amber: "bg-amber-100 text-amber-800",
  red: "bg-red-100 text-red-800",
  green: "bg-green-100 text-green-800",
};

export const Badge = ({ tone = "slate", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>
);

// A row of joined buttons where exactly one is chosen (Upcoming / Past, an application filter...).
export const Segmented = <T extends string>({ options, labels, value, onChange }: { options: T[]; labels: Record<T, string>; value: T; onChange: (v: T) => void }) => (
  <div className="inline-flex overflow-hidden rounded-md border border-slate-300 text-sm">
    {options.map((o) => (
      <button key={o} type="button" className={`px-3 py-1.5 ${value === o ? "bg-indigo-600 text-white" : "bg-white text-slate-700 hover:bg-slate-50"}`} onClick={() => onChange(o)}>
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
  <div className="flex gap-1 overflow-x-auto border-b border-slate-200" role="tablist">
    {tabs.map((tab) => (
      <button
        key={tab}
        type="button"
        role="tab"
        aria-selected={tab === active}
        onClick={() => onChange(tab)}
        className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${tab === active ? "border-indigo-600 text-indigo-700" : "border-transparent text-slate-600 hover:text-slate-900"}`}
      >
        {labels[tab]}
      </button>
    ))}
  </div>
);

export const dangerButton =
  "rounded-md border border-red-300 bg-white px-4 py-2 text-sm font-medium text-red-700 shadow-sm hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50";

// A form field: a label above its input, and an optional hint under it.
export const Field = ({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) => (
  <label className="block space-y-1">
    <span className="block text-sm font-medium text-slate-700">{label}</span>
    {children}
    {hint && <span className="block text-xs text-slate-500">{hint}</span>}
  </label>
);

import { useEffect, useRef, type ReactNode } from "react";

// A row of joined buttons where exactly one is chosen, such as Upcoming or Past, an application filter, or light or dark.
// A label may be an icon. Then give ariaLabels, so a screen reader still says what each one is.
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
  <div className="inline-flex rounded-xl border border-line bg-subtle p-1 text-sm shadow-[inset_0_1px_2px_rgb(0_0_0/0.05)]">
    {options.map((o) => (
      <button
        key={o}
        type="button"
        aria-pressed={value === o}
        aria-label={ariaLabels?.[o]}
        className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg px-3 py-1 font-medium transition-[background-color,color,box-shadow] duration-150 ${value === o ? "bg-surface text-ink shadow-card" : "text-ink-muted hover:text-ink"}`}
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

// A row of tabs. The active one is underlined. On a phone the row scrolls sideways, and the active tab is scrolled into view
// (one opened from an address like ?tab=money would otherwise sit off screen). overflow-y-hidden: the underline's -1px
// margin would otherwise give the row a vertical scrollbar.
export const Tabs = <T extends string>({ tabs, labels, active, onChange }: { tabs: T[]; labels: Record<T, string>; active: T; onChange: (tab: T) => void }) => {
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const el = activeRef.current;
    const row = el?.parentElement;
    if (!el || !row) return;
    // Scroll only the row, never the page.
    if (el.offsetLeft < row.scrollLeft || el.offsetLeft + el.offsetWidth > row.scrollLeft + row.clientWidth) row.scrollLeft = el.offsetLeft - 16;
  }, [active]);

  return (
    <div className="relative flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line [scrollbar-width:none]" role="tablist">
      {tabs.map((tab) => (
        <button
          key={tab}
          ref={tab === active ? activeRef : undefined}
          type="button"
          role="tab"
          aria-selected={tab === active}
          onClick={() => onChange(tab)}
          className={`-mb-px min-h-11 whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors duration-150 ${tab === active ? "border-brand text-brand" : "border-transparent text-ink-muted hover:border-line hover:text-ink"}`}
        >
          {labels[tab]}
        </button>
      ))}
    </div>
  );
};

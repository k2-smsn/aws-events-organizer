import type { ReactNode } from "react";

// The white (or dark) box most content sits in. flush = no padding, for a list whose rows reach the edges.
export const Card = ({ children, className = "", flush = false }: { children: ReactNode; className?: string; flush?: boolean }) => (
  <div className={`rounded-xl border border-line bg-surface shadow-sm ${flush ? "overflow-hidden" : "p-4 sm:p-5"} ${className}`}>{children}</div>
);

// The top of a page: its title, an optional line under it, and buttons on the right (under the title on a phone).
export const PageHeader = ({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) => (
  <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
      {subtitle && <p className="mt-1 text-sm text-ink-muted">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
  </div>
);

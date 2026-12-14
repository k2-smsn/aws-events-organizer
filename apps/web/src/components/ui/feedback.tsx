import type { ReactNode } from "react";

export const Spinner = ({ label = "Loading..." }: { label?: string }) => (
  <p className="py-10 text-center text-sm text-ink-muted" role="status">
    {label}
  </p>
);

// Grey shapes where content will appear, so the page does not jump when it arrives. lines is how many bars.
export const Skeleton = ({ lines = 3, label = "Loading..." }: { lines?: number; label?: string }) => (
  <div className="animate-pulse space-y-3 py-4" role="status" aria-label={label}>
    {Array.from({ length: lines }, (_, i) => (
      <div key={i} className={`h-4 rounded bg-subtle ${i === lines - 1 ? "w-2/3" : "w-full"}`} />
    ))}
  </div>
);

// A grey card the shape of an event or ticket card, while a list loads. cover adds the picture band on top.
export const CardSkeleton = ({ cover = false, label = "Loading..." }: { cover?: boolean; label?: string }) => (
  <div className="animate-pulse overflow-hidden rounded-2xl border border-line/80 bg-surface shadow-card" role="status" aria-label={label}>
    {cover && <div className="aspect-[3/1] w-full bg-subtle" />}
    <div className="space-y-3 p-4">
      <div className="h-3 w-1/4 rounded bg-subtle" />
      <div className="h-5 w-2/3 rounded bg-subtle" />
      <div className="h-3 w-1/2 rounded bg-subtle" />
      <div className="h-3 w-1/3 rounded bg-subtle" />
    </div>
  </div>
);

export const ErrorBox = ({ children }: { children: ReactNode }) => (
  <div className="rounded-xl border border-danger/30 bg-danger/10 px-4 py-3 text-sm text-danger" role="alert">
    {children}
  </div>
);

// A short message about what just happened, such as back from paying, a hold, or a refund on its way. Green means done, and
// amber means wait or take care. role status lets a screen reader say it without moving focus.
export const Notice = ({ tone, children }: { tone: "success" | "warning"; children: ReactNode }) => (
  <div className={`rounded-xl border p-4 text-sm text-ink ${tone === "success" ? "border-success/30 bg-success/10" : "border-warning/30 bg-warning/10"}`} role="status">
    {children}
  </div>
);

// What a page shows when a list is empty: a short title, one line saying why, and where to go next.
export const EmptyState = ({ icon, title, children, action }: { icon?: ReactNode; title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
    {icon && <div className="mb-2 rounded-2xl bg-linear-to-b from-brand-soft to-subtle p-3.5 text-brand-ink shadow-card ring-1 ring-brand/15">{icon}</div>}
    <p className="text-base font-semibold text-ink">{title}</p>
    {children && <div className="max-w-sm text-sm text-ink-muted">{children}</div>}
    {action && <div className="mt-3">{action}</div>}
  </div>
);

type Tone = "neutral" | "brand" | "success" | "warning" | "danger" | "info";
const tones: Record<Tone, string> = {
  neutral: "bg-subtle text-ink-muted ring-line",
  brand: "bg-brand-soft text-brand-ink ring-brand/20",
  success: "bg-success/10 text-success ring-success/20",
  warning: "bg-warning/10 text-warning ring-warning/20",
  danger: "bg-danger/10 text-danger ring-danger/20",
  info: "bg-info/10 text-info ring-info/20",
};

export const Badge = ({ tone = "neutral", children }: { tone?: Tone; children: ReactNode }) => (
  <span className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${tones[tone]}`}>{children}</span>
);

import type { ButtonHTMLAttributes } from "react";

// Button looks as class strings, so a Link can look like a button too. At least 44 px tall (a thumb on a phone). A
// button sinks one pixel while pressed. The main button has a faint light sheen on top and a light top edge, so it reads
// as a raised, solid key.
const base =
  "inline-flex min-h-11 select-none items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition-[background-color,border-color,box-shadow,transform,color] duration-150 active:translate-y-px disabled:pointer-events-none disabled:opacity-50";
export const primaryButton = `${base} bg-brand bg-linear-to-b from-white/15 to-transparent text-on-fill shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_1px_2px_rgb(0_0_0/0.12),0_4px_12px_-4px_color-mix(in_oklab,var(--brand)_60%,transparent)] hover:bg-brand-hover`;
export const secondaryButton = `${base} border border-line bg-surface text-ink shadow-card hover:border-ink-muted/40 hover:bg-subtle`;
export const dangerButton = `${base} border border-danger/40 bg-surface text-danger shadow-card hover:bg-danger/10`;
export const quietButton = `${base} text-ink-muted hover:bg-subtle hover:text-ink`;

const variants = { primary: primaryButton, secondary: secondaryButton, danger: dangerButton, quiet: quietButton };

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: keyof typeof variants;
  busy?: boolean;
  busyLabel?: string;
};

// The button under a paged list. A page can come back shorter than the limit (hidden items are dropped), so it shows
// whenever there is a next cursor, not when a page was full.
export const LoadMore = ({ hasNextPage, loading, onLoad }: { hasNextPage: boolean; loading: boolean; onLoad: () => void }) =>
  hasNextPage ? (
    <div className="mt-6 text-center">
      <Button variant="secondary" busy={loading} busyLabel="Loading..." onClick={onLoad}>
        Load more
      </Button>
    </div>
  ) : null;

// A plain button (type="button" unless told otherwise). While busy it is disabled and shows busyLabel, so a double click
// never sends the same request twice.
export const Button = ({ variant = "primary", busy = false, busyLabel, type = "button", className = "", disabled, children, ...rest }: ButtonProps) => (
  <button type={type} className={`${variants[variant]} ${className}`} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
    {busy && busyLabel ? busyLabel : children}
  </button>
);

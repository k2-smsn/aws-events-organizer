import type { ButtonHTMLAttributes } from "react";

// Button looks as class strings, so a Link can look like a button too. At least 44 px tall (a thumb on a phone).
const base =
  "inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50";
export const primaryButton = `${base} bg-brand text-on-fill shadow-sm hover:bg-brand-hover`;
export const secondaryButton = `${base} border border-line bg-surface text-ink shadow-sm hover:bg-subtle`;
export const dangerButton = `${base} border border-danger/40 bg-surface text-danger hover:bg-danger/10`;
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

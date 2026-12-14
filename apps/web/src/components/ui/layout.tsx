import type { ReactNode } from "react";

// The white or dark box most content sits in. flush means no padding, for a list whose rows reach the edges.
export const Card = ({ children, className = "", flush = false }: { children: ReactNode; className?: string; flush?: boolean }) => (
  <div className={`rounded-2xl border border-line/80 bg-surface shadow-card ${flush ? "overflow-hidden" : "p-4 sm:p-5"} ${className}`}>{children}</div>
);

// A card cut like a paper ticket: the event above, a dashed tear line with a round notch on each side, and the stub below
// (tier, price and what can be done). The notches are circles in the canvas colour whose outer half the card hides.
// accent tints the edge for a ticket that needs attention, such as one awaiting payment.
export const TicketCard = ({ top, stub, accent = "" }: { top: ReactNode; stub: ReactNode; accent?: string }) => {
  const notch = "absolute top-1/2 h-7 w-7 -translate-y-1/2 rounded-full border border-line/80 bg-canvas shadow-[inset_0_1px_3px_rgb(0_0_0/0.08)]";
  return (
    <div className={`overflow-hidden rounded-2xl border border-line/80 bg-surface shadow-card ${accent}`}>
      <div className="space-y-2 p-5">{top}</div>
      <div className="relative h-7 bg-linear-to-b from-transparent from-50% to-subtle/40 to-50%" aria-hidden="true">
        <span className={`${notch} -left-3.5`} />
        <span className="absolute inset-x-6 top-1/2 border-t-2 border-dashed border-line" />
        <span className={`${notch} -right-3.5`} />
      </div>
      <div className="space-y-2 bg-subtle/40 p-5 pt-2">{stub}</div>
    </div>
  );
};

// The top of a page: its title, an optional line under it, and buttons on the right (under the title on a phone).
export const PageHeader = ({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) => (
  <div className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
    <div>
      <h1 className="text-2xl font-semibold tracking-tight text-ink sm:text-3xl">{title}</h1>
      {subtitle && <p className="mt-1.5 text-sm text-ink-muted">{subtitle}</p>}
    </div>
    {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
  </div>
);

// A card with a heading: one part of a longer page (an editor's sections, the Settings tab). actions sit right of the title.
export const Section = ({ title, children, actions }: { title: string; children: ReactNode; actions?: ReactNode }) => (
  <Card>
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-semibold tracking-tight text-ink">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  </Card>
);

import { CalendarDays, MapPin } from "lucide-react";
import { Link } from "react-router";
import type { EventCard } from "../api/types";
import { bandOf, dateTile } from "../lib/card-look";
import { formatDateTime, formatPrice } from "../lib/format";
import { Soon } from "./Soon";
import { Badge } from "./ui";

// The month and day in a small frosted tile on the card's picture, so a list can be read by date at a glance.
const DateTile = ({ iso }: { iso: string }) => {
  const { month, day } = dateTile(iso);
  if (!day) return null;
  return (
    <span className="absolute left-3 top-3 flex w-12 flex-col items-center rounded-xl bg-surface/90 py-1 leading-none shadow-card backdrop-blur" aria-hidden="true">
      <span className="text-[0.625rem] font-bold tracking-wider text-brand">{month}</span>
      <span className="mt-0.5 text-lg font-semibold tabular-nums text-ink">{day}</span>
    </span>
  );
};

// One event in a list, linking to its page. Managers' lists also hold drafts and recalled events, which get a badge.
// Every card has a picture: the cover, or a gradient band chosen by the event id. The card lifts a little under the
// pointer. The card is the same height in a row with or without a cover: the price sits at the bottom.
export const EventCardLink = ({ event, showOrg = true }: { event: EventCard; showOrg?: boolean }) => (
  <Link
    to={`/events/${encodeURIComponent(event.eventId)}`}
    className="group flex flex-col overflow-hidden rounded-2xl border border-line/80 bg-surface shadow-card transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-brand/30 hover:shadow-raised"
  >
    <div className="relative aspect-[3/1] w-full overflow-hidden">
      {event.coverUrl ? (
        <>
          <img src={event.coverUrl} alt="" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" loading="lazy" />
          <span className="absolute inset-0 bg-linear-to-t from-black/25 to-transparent" aria-hidden="true" />
        </>
      ) : (
        <span className={`absolute inset-0 bg-linear-to-br ${bandOf(event.eventId)} dark:brightness-[0.65]`} aria-hidden="true">
          <span className="absolute inset-0 bg-[radial-gradient(circle_at_85%_20%,rgb(255_255_255/0.28),transparent_45%)]" />
          <CalendarDays className="absolute -bottom-4 right-4 h-24 w-24 text-white/15 transition-transform duration-500 group-hover:-rotate-6" />
        </span>
      )}
      <DateTile iso={event.startsAt} />
    </div>
    <div className="flex flex-1 flex-col gap-1 p-4">
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {event.status === "draft" && <Badge>Draft</Badge>}
        {event.status === "recalled" && <Badge tone="danger">Recalled</Badge>}
        {event.visibility === "members" && <Badge tone="warning">Members only</Badge>}
        {event.soldOut && <Badge tone="danger">Sold out</Badge>}
        {event.earlyBirdActive && <Badge tone="success">Early bird</Badge>}
      </div>
      <h2 className="text-lg font-semibold tracking-tight text-ink transition-colors group-hover:text-brand-ink">{event.title}</h2>
      {showOrg && <p className="text-sm text-ink-muted">{event.orgName ?? "Unknown organization"}</p>}
      <p className="mt-2 flex items-center gap-2 text-sm text-ink">
        <CalendarDays className="h-4 w-4 shrink-0 text-ink-muted" aria-hidden="true" />
        <span>
          <Soon startsAt={event.startsAt} endsAt={event.endsAt} />
          {formatDateTime(event.startsAt)}
        </span>
      </p>
      <p className="flex items-center gap-2 text-sm text-ink-muted">
        <MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />
        {event.location}
      </p>
      {event.fromPriceCents !== null && (
        <p className="mt-auto pt-3 text-sm font-semibold tabular-nums text-brand">{event.fromPriceCents === 0 ? "Free" : `From ${formatPrice(event.fromPriceCents)}`}</p>
      )}
    </div>
  </Link>
);

import { CalendarDays, MapPin } from "lucide-react";
import { Link } from "react-router";
import type { EventCard } from "../api/types";
import { formatDateTime, formatPrice } from "../lib/format";
import { Soon } from "./Soon";
import { Badge } from "./ui";

// One event in a list, linking to its page. Managers' lists also hold drafts and recalled events, which get a badge.
// The card is the same height in a row with or without a cover: the price sits at the bottom.
export const EventCardLink = ({ event, showOrg = true }: { event: EventCard; showOrg?: boolean }) => (
  <Link
    to={`/events/${encodeURIComponent(event.eventId)}`}
    className="flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-sm transition hover:border-brand/40 hover:shadow-md"
  >
    {event.coverUrl && <img src={event.coverUrl} alt="" className="aspect-[3/1] w-full object-cover" loading="lazy" />}
    <div className="flex flex-1 flex-col gap-1 p-4">
      <div className="flex flex-wrap items-center gap-2 empty:hidden">
        {event.status === "draft" && <Badge>Draft</Badge>}
        {event.status === "recalled" && <Badge tone="danger">Recalled</Badge>}
        {event.visibility === "members" && <Badge tone="warning">Members only</Badge>}
        {event.soldOut && <Badge tone="danger">Sold out</Badge>}
        {event.earlyBirdActive && <Badge tone="success">Early bird</Badge>}
      </div>
      <h2 className="text-lg font-semibold text-ink">{event.title}</h2>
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
        <p className="mt-auto pt-3 text-sm font-semibold text-brand">{event.fromPriceCents === 0 ? "Free" : `From ${formatPrice(event.fromPriceCents)}`}</p>
      )}
    </div>
  </Link>
);

import { Link } from "react-router";
import type { EventCard } from "../api/types";
import { formatDateTime, formatPrice } from "../lib/format";
import { Badge } from "./ui";

// One event in a list, linking to its page. Managers' lists also hold drafts and recalled events, which get a badge.
export const EventCardLink = ({ event, showOrg = true }: { event: EventCard; showOrg?: boolean }) => (
  <Link
    to={`/events/${encodeURIComponent(event.eventId)}`}
    className="block overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm transition hover:border-indigo-300 hover:shadow"
  >
    {event.coverUrl && <img src={event.coverUrl} alt="" className="aspect-[3/1] w-full object-cover" loading="lazy" />}
    <div className="p-4">
      <div className="mb-1 flex flex-wrap items-center gap-2">
        {event.status === "draft" && <Badge>Draft</Badge>}
        {event.status === "recalled" && <Badge tone="red">Recalled</Badge>}
        {event.visibility === "members" && <Badge tone="amber">Members only</Badge>}
        {event.soldOut && <Badge tone="red">Sold out</Badge>}
        {event.earlyBirdActive && <Badge tone="green">Early bird</Badge>}
      </div>
      <h2 className="text-lg font-semibold">{event.title}</h2>
      {showOrg && <p className="text-sm text-slate-600">{event.orgName ?? "Unknown organization"}</p>}
      <p className="mt-2 text-sm">{formatDateTime(event.startsAt)}</p>
      <p className="text-sm text-slate-600">{event.location}</p>
      {event.fromPriceCents !== null && (
        <p className="mt-2 text-sm font-medium text-indigo-700">{event.fromPriceCents === 0 ? "Free" : `From ${formatPrice(event.fromPriceCents)}`}</p>
      )}
    </div>
  </Link>
);

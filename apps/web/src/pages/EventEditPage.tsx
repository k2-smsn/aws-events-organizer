import { Link, useParams } from "react-router";
import { ApiError } from "../api/client";
import { useEvent } from "../api/queries";
import { ImagePicker } from "../components/ImagePicker";
import { Badge, ErrorBox, Spinner } from "../components/ui";
import { errorMessage } from "../lib/format";
import { COVER_MAX_SIDE } from "../lib/images";
import { DetailsSection, StatusSection, TiersSection, VisibilitySection } from "./event-edit/sections";

const STATUS_BADGE = { draft: <Badge>Draft</Badge>, published: <Badge tone="green">Published</Badge>, recalled: <Badge tone="red">Recalled</Badge> };

// /orgs/:orgId/events/:eventId/edit: what a manager may change depends on the status (draft: everything; published: the
// description, the cover and unpublishing; recalled: only removing the cover). Sections reset from the saved event after
// every save (their key is the event's version stamp), because every change bumps it.
export const EventEditPage = () => {
  const { orgId = "", eventId = "" } = useParams();
  const query = useEvent(eventId);

  if (query.isPending) return <Spinner />;
  if (query.error) {
    const missing = query.error instanceof ApiError && query.error.status === 404;
    return <ErrorBox>{missing ? "This event does not exist, or you can no longer open it." : errorMessage(query.error)}</ErrorBox>;
  }
  const event = query.data;
  if (!event.canManage || event.orgId !== orgId) return <ErrorBox>You cannot manage this event.</ErrorBox>;
  const version = event.updatedAt;
  const base = `/orgs/${encodeURIComponent(orgId)}/events/${encodeURIComponent(eventId)}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-4 text-sm font-medium">
        <Link to={`/orgs/${encodeURIComponent(orgId)}?tab=events`} className="text-indigo-700 hover:underline">
          &larr; The organization&apos;s events
        </Link>
        <Link to={`/events/${encodeURIComponent(eventId)}`} className="text-indigo-700 hover:underline">
          View the event page
        </Link>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <h1 className="text-2xl font-semibold">{event.title}</h1>
        {STATUS_BADGE[event.status]}
      </div>
      <StatusSection key={`status-${version}`} event={event} />
      <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
        <h2 className="text-lg font-semibold">Cover image</h2>
        <ImagePicker
          base={`${base}/cover`}
          url={event.coverUrl}
          refresh={[["event", eventId], ["org-page-events", orgId], ["events"]]}
          previewClass="aspect-[3/1] w-full max-w-xl"
          hint="PNG, JPEG or WebP, at least 200 pixels a side. Big photos are made smaller before upload. A wide picture (3:1) fits best."
          canUpload={event.status !== "recalled"}
          maxSide={COVER_MAX_SIDE}
        />
      </section>
      {event.status !== "recalled" && <DetailsSection key={`details-${version}`} event={event} />}
      {event.status === "draft" && (
        <>
          <TiersSection key={`tiers-${version}`} event={event} />
          <VisibilitySection key={`visibility-${version}`} event={event} />
        </>
      )}
    </div>
  );
};

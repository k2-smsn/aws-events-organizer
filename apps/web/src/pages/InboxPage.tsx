import { Bell, CheckCheck } from "lucide-react";
import { useNavigate } from "react-router";
import { useMarkRead } from "../api/mutations";
import { useInbox } from "../api/queries";
import type { InboxNote } from "../api/types";
import { Button, Card, EmptyState, ErrorBox, LoadMore, PageHeader, Skeleton } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { errorMessage, formatDateTime } from "../lib/format";
import { noteLink } from "../lib/notifications";

// One note: unread ones are bold with a dot. A click marks it read and opens what it is about (if anything).
const NoteRow = ({ note, onOpen }: { note: InboxNote; onOpen: (note: InboxNote) => void }) => {
  const unread = note.readAt === null;
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(note)}
        className={`flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-subtle ${unread ? "bg-brand-soft/60" : ""}`}
      >
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${unread ? "bg-brand" : "bg-transparent"}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className={`block text-sm ${unread ? "font-semibold text-ink" : "text-ink-muted"}`}>
            {note.title}
            {unread && <span className="sr-only"> (unread)</span>}
          </span>
          <span className="mt-0.5 block text-sm text-ink-muted">{note.body}</span>
          <span className="mt-1 block text-xs text-ink-muted">{formatDateTime(note.createdAt)}</span>
        </span>
      </button>
    </li>
  );
};

// /inbox: the signed-in user's notes, newest first, 20 at a time.
export const InboxPage = () => {
  usePageTitle("Inbox");
  const navigate = useNavigate();
  const inbox = useInbox();
  const markRead = useMarkRead();

  const notes = inbox.data?.pages.flatMap((p) => p.notifications) ?? [];
  const anyUnread = notes.some((n) => n.readAt === null);

  // Marking read runs on its own; the page does not wait for it before opening the link.
  const open = (note: InboxNote) => {
    if (note.readAt === null) markRead.mutate({ id: note.id });
    const link = noteLink(note);
    if (link) navigate(link);
  };

  return (
    <div>
      <PageHeader
        title="Inbox"
        subtitle="Notifications are kept for 90 days."
        actions={
          <Button variant="secondary" disabled={!anyUnread} busy={markRead.isPending} busyLabel="Saving..." onClick={() => markRead.mutate({ all: true })}>
            <CheckCheck className="h-4 w-4" aria-hidden="true" />
            Mark all as read
          </Button>
        }
      />

      {markRead.error && (
        <div className="mb-4">
          <ErrorBox>{errorMessage(markRead.error)}</ErrorBox>
        </div>
      )}

      {inbox.isPending ? (
        <Card>
          <Skeleton lines={4} label="Loading notifications..." />
        </Card>
      ) : inbox.error ? (
        <ErrorBox>{errorMessage(inbox.error)}</ErrorBox>
      ) : notes.length === 0 ? (
        <Card>
          <EmptyState icon={<Bell className="h-6 w-6" aria-hidden="true" />} title="No notifications yet">
            Ticket confirmations, refunds, recalls and event reminders show up here.
          </EmptyState>
        </Card>
      ) : (
        <>
          <Card flush>
            <ul className="divide-y divide-line">
              {notes.map((note) => (
                <NoteRow key={note.id} note={note} onOpen={open} />
              ))}
            </ul>
          </Card>
          <LoadMore hasNextPage={inbox.hasNextPage} loading={inbox.isFetchingNextPage} onLoad={() => void inbox.fetchNextPage()} />
        </>
      )}
    </div>
  );
};

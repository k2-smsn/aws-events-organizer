import { useNavigate } from "react-router";
import { useMarkRead } from "../api/mutations";
import { useInbox } from "../api/queries";
import type { InboxNote } from "../api/types";
import { ErrorBox, Spinner, secondaryButton } from "../components/ui";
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
        className={`flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-slate-50 ${unread ? "bg-indigo-50/40" : ""}`}
      >
        <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${unread ? "bg-indigo-600" : "bg-transparent"}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className={`block text-sm ${unread ? "font-semibold text-slate-900" : "text-slate-700"}`}>
            {note.title}
            {unread && <span className="sr-only"> (unread)</span>}
          </span>
          <span className="mt-0.5 block text-sm text-slate-600">{note.body}</span>
          <span className="mt-1 block text-xs text-slate-400">{formatDateTime(note.createdAt)}</span>
        </span>
      </button>
    </li>
  );
};

// /inbox: the signed-in user's notes, newest first, 20 at a time.
export const InboxPage = () => {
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
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold text-slate-900">Inbox</h1>
        <button
          type="button"
          className={secondaryButton}
          disabled={!anyUnread || markRead.isPending}
          onClick={() => markRead.mutate({ all: true })}
        >
          {markRead.isPending ? "Saving..." : "Mark all as read"}
        </button>
      </div>

      {markRead.error && <ErrorBox>{errorMessage(markRead.error)}</ErrorBox>}

      {inbox.isPending ? (
        <Spinner />
      ) : inbox.error ? (
        <ErrorBox>{errorMessage(inbox.error)}</ErrorBox>
      ) : notes.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 px-4 py-10 text-center text-sm text-slate-500">
          No notifications yet. Ticket confirmations, refunds, recalls and event reminders show up here.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
            {notes.map((note) => (
              <NoteRow key={note.id} note={note} onOpen={open} />
            ))}
          </ul>
          {inbox.hasNextPage && (
            <div className="text-center">
              <button type="button" className={secondaryButton} disabled={inbox.isFetchingNextPage} onClick={() => void inbox.fetchNextPage()}>
                {inbox.isFetchingNextPage ? "Loading..." : "Load more"}
              </button>
            </div>
          )}
          <p className="text-center text-xs text-slate-400">Notifications are kept for 90 days.</p>
        </>
      )}
    </div>
  );
};

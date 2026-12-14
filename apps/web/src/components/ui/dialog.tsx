import { useEffect, useRef, type ReactNode } from "react";
import type { ConfirmText } from "../../lib/format";
import { Button } from "./buttons";

// Asks before something that cannot be undone, and says what will happen (the browser's confirm() can only say "OK").
// Built on <dialog>: the browser keeps keyboard focus inside it and Escape closes it. Escape, a click outside the box and
// "Keep" all mean no. The confirm button names the action ("Cancel ticket", never "OK").
export const ConfirmDialog = ({
  open,
  title,
  children,
  confirmLabel,
  danger = false,
  busy = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  children: ReactNode;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl border border-line bg-surface p-0 text-ink shadow-overlay backdrop:bg-black/40"
      onCancel={(e) => {
        e.preventDefault(); // React decides when it closes
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose(); // the backdrop, not the box
      }}
    >
      <div className="space-y-3 p-5">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        <div className="text-sm text-ink-muted">{children}</div>
      </div>
      <div className="flex flex-col-reverse gap-2 rounded-b-2xl border-t border-line bg-subtle/60 p-4 sm:flex-row sm:justify-end">
        <Button variant="secondary" disabled={busy} onClick={onClose}>
          Keep
        </Button>
        <Button variant={danger ? "danger" : "primary"} busy={busy} busyLabel="Working..." onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
};

// A ConfirmDialog filled from a tested text rule, a ConfirmText from src/lib. null means closed.
export const AskDialog = ({ text, busy, onConfirm, onClose }: { text: ConfirmText | null; busy: boolean; onConfirm: () => void; onClose: () => void }) => (
  <ConfirmDialog open={text !== null} title={text?.title ?? ""} confirmLabel={text?.confirmLabel ?? ""} danger={text?.danger} busy={busy} onConfirm={onConfirm} onClose={onClose}>
    <p>{text?.body}</p>
  </ConfirmDialog>
);

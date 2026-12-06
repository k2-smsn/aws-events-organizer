import { useState } from "react";
import { useEventChange } from "../api/mutations";
import type { EventDetail } from "../api/types";
import { recallReasonError } from "../lib/event-form";
import { actionError } from "../lib/org-page";
import { dangerButton, ErrorBox, Field, inputClass, secondaryButton } from "./ui";

// Recall: for someone with events.recall, on a published event that has not started. FINAL: the event leaves the list,
// holds are released, free tickets cancelled and paid tickets refunded in the background. Holders read the reason.
export const RecallPanel = ({ event }: { event: EventDetail }) => {
  const change = useEventChange(event.orgId, event.eventId);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const recall = () => {
    const bad = recallReasonError(reason);
    setProblem(bad);
    if (bad) return;
    if (!window.confirm("Recall this event? This cannot be undone: every ticket is released or refunded.")) return;
    change.mutate({ method: "POST", path: "/recall", body: { reason: reason.trim() } });
  };

  if (!open) {
    return (
      <button type="button" className={dangerButton} onClick={() => setOpen(true)}>
        Recall event
      </button>
    );
  }
  return (
    <div className="space-y-3 rounded-lg border border-danger/40 bg-danger/10 p-4">
      <p className="text-sm text-danger">
        Recalling takes the event off sale for good. Holds are released, free tickets cancelled and paid tickets refunded in full. Ticket holders see the reason.
      </p>
      <Field label="Reason (5 to 500 characters)">
        <textarea className={inputClass} rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {(problem || change.error) && <ErrorBox>{problem ?? actionError(change.error)}</ErrorBox>}
      <div className="flex gap-2">
        <button type="button" className={dangerButton} disabled={change.isPending} onClick={recall}>
          {change.isPending ? "Recalling..." : "Recall for good"}
        </button>
        <button type="button" className={secondaryButton} onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </div>
  );
};

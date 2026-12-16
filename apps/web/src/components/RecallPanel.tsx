import { useState } from "react";
import { useEventChange } from "../api/mutations";
import type { EventDetail } from "../api/types";
import { recallConfirm, recallReasonError } from "../lib/event-form";
import { actionError } from "../lib/org-page";
import { AskDialog, Button, ErrorBox, Field, inputClass } from "./ui";

// Recall: for someone with events.recall, on a published event that has not started. FINAL: the event leaves the list,
// holds are released, free tickets cancelled and paid tickets refunded in the background. Holders read the reason.
// "Recall for good" checks the reason first, then asks in a dialog that repeats it; the dialog stays open (busy) until the
// server answers.
export const RecallPanel = ({ event }: { event: EventDetail }) => {
  const change = useEventChange(event.orgId, event.eventId);
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [problem, setProblem] = useState<string | null>(null);

  const check = () => {
    const bad = recallReasonError(reason);
    setProblem(bad);
    change.reset();
    if (!bad) setAsking(true);
  };

  if (!open) {
    return (
      <Button variant="danger" onClick={() => setOpen(true)}>
        Recall event
      </Button>
    );
  }
  return (
    <div className="space-y-3 rounded-xl border border-danger/40 bg-danger/10 p-4">
      <p className="text-sm text-ink">
        Recalling takes the event off sale for good. Holds are released, free tickets cancelled and paid tickets refunded in full. Ticket holders see the reason.
      </p>
      <Field label="Reason (5 to 500 characters)">
        <textarea className={inputClass} rows={3} minLength={5} maxLength={500} required value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      {(problem || change.error) && <ErrorBox>{problem ?? actionError(change.error)}</ErrorBox>}
      <div className="flex gap-2">
        <Button variant="danger" disabled={change.isPending} onClick={check}>
          Recall for good
        </Button>
        <Button variant="secondary" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      <AskDialog
        text={asking ? recallConfirm(event.title, reason) : null}
        busy={change.isPending}
        onConfirm={() => change.mutate({ method: "POST", path: "/recall", body: { reason: reason.trim() } }, { onSettled: () => setAsking(false) })}
        onClose={() => setAsking(false)}
      />
    </div>
  );
};

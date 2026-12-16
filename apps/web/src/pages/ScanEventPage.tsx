import { useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useCheckIn } from "../api/mutations";
import { useEvent } from "../api/queries";
import { CodeScanner } from "../components/CodeScanner";
import { Button, ErrorBox, inputClass, Notice, PageHeader, Skeleton } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { errorMessage, formatDateTime } from "../lib/format";
import { isOpenForCheckIn, isRepeatScan, type ScanOutcome } from "../lib/scan";
import { useNow } from "../hooks/useNow";

type Phase = "scanning" | "sending" | "result";

// The second screen of checking people in: scan the tickets of ONE event. The camera stays on. A result, green or red,
// covers it and stays until the officer taps Scan next, and codes the camera sees meanwhile are ignored, so a result is never overwritten.
export const ScanEventPage = () => {
  const { eventId = "" } = useParams();
  const event = useEvent(eventId);
  usePageTitle(event.data ? `Scan: ${event.data.title}` : "Scan tickets");
  const { mutateAsync: checkIn } = useCheckIn(eventId);
  const now = useNow(30_000);

  const [phase, setPhase] = useState<Phase>("scanning");
  const phaseRef = useRef<Phase>("scanning"); // read by the camera callback, which must not wait for a re-render
  const last = useRef<{ code: string; at: number } | null>(null);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [pasted, setPasted] = useState("");

  const goTo = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  const submit = async (code: string) => {
    if (phaseRef.current !== "scanning" || isRepeatScan(last.current, code, Date.now())) return;
    goTo("sending");
    last.current = { code, at: 0 };
    setOutcome(await checkIn(code));
    goTo("result");
  };

  const scanNext = () => {
    if (last.current) last.current = { ...last.current, at: Date.now() };
    setOutcome(null);
    setPasted("");
    goTo("scanning");
  };

  return (
    <div className="space-y-4">
      <Link to="/scan" className="text-sm font-medium text-brand hover:underline">
        &larr; Change event
      </Link>
      {event.isPending && <Skeleton lines={2} />}
      {event.error && <ErrorBox>{errorMessage(event.error)}</ErrorBox>}
      {event.data && (
        <>
          <PageHeader title={event.data.title} subtitle={formatDateTime(event.data.startsAt)} />
          {!isOpenForCheckIn(event.data, now) && <Notice tone="warning">Check-in is not open for this event right now.</Notice>}
        </>
      )}

      <div className="relative min-h-[16rem] max-w-md">
        <CodeScanner onCode={(code) => void submit(code)} />
        {phase !== "scanning" && (
          <div
            role="status"
            aria-live="polite"
            className={`absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-lg p-4 text-center ${
              phase === "sending" ? "bg-ink-muted text-on-fill" : outcome?.ok ? "bg-success text-on-fill" : "bg-danger text-on-fill"
            }`}
          >
            {phase === "sending" && <p className="text-xl font-semibold">Checking...</p>}
            {phase === "result" && outcome && (
              <>
                <p className="text-3xl font-bold">{outcome.title}</p>
                {outcome.detail && <p className="text-base">{outcome.detail}</p>}
                <button type="button" autoFocus className="mt-2 rounded-md bg-surface px-5 py-2 text-base font-semibold text-ink shadow" onClick={scanNext}>
                  Scan next
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <details className="max-w-md rounded-2xl border border-line/80 bg-surface p-4 shadow-card">
        <summary className="cursor-pointer text-sm font-medium text-ink-muted">Paste a code instead</summary>
        <div className="mt-3 space-y-2">
          <textarea className={inputClass} rows={3} maxLength={300} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="v1...." />
          <Button variant={pasted.trim() ? "primary" : "secondary"} disabled={phase !== "scanning" || !pasted.trim()} onClick={() => void submit(pasted.trim())}>
            Check in
          </Button>
        </div>
      </details>
    </div>
  );
};

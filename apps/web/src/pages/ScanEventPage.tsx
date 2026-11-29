import { useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { useCheckIn } from "../api/mutations";
import { useEvent } from "../api/queries";
import { CodeScanner } from "../components/CodeScanner";
import { ErrorBox, inputClass, primaryButton, secondaryButton, Spinner } from "../components/ui";
import { errorMessage, formatDateTime } from "../lib/format";
import { isOpenForCheckIn, isRepeatScan, type ScanOutcome } from "../lib/scan";
import { useNow } from "../lib/useNow";

type Phase = "scanning" | "sending" | "result";

// Step 2: scan the tickets of ONE event. The camera stays on; a result (green or red) covers it and stays until the
// officer taps "Scan next", and codes the camera sees meanwhile are ignored, so a result is never overwritten.
export const ScanEventPage = () => {
  const { eventId = "" } = useParams();
  const event = useEvent(eventId);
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
      <Link to="/scan" className="text-sm text-indigo-700 hover:underline">
        Change event
      </Link>
      {event.isPending && <Spinner />}
      {event.error && <ErrorBox>{errorMessage(event.error)}</ErrorBox>}
      {event.data && (
        <div>
          <h1 className="text-2xl font-semibold">{event.data.title}</h1>
          <p className="text-sm text-slate-600">{formatDateTime(event.data.startsAt)}</p>
          {!isOpenForCheckIn(event.data, now) && <p className="mt-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">Check-in is not open for this event right now.</p>}
        </div>
      )}

      <div className="relative min-h-[16rem] max-w-md">
        <CodeScanner onCode={(code) => void submit(code)} />
        {phase !== "scanning" && (
          <div
            role="status"
            aria-live="polite"
            className={`absolute inset-0 flex flex-col items-center justify-center gap-3 rounded-lg p-4 text-center ${
              phase === "sending" ? "bg-slate-700 text-white" : outcome?.ok ? "bg-green-600 text-white" : "bg-red-600 text-white"
            }`}
          >
            {phase === "sending" && <p className="text-xl font-semibold">Checking...</p>}
            {phase === "result" && outcome && (
              <>
                <p className="text-3xl font-bold">{outcome.title}</p>
                {outcome.detail && <p className="text-base">{outcome.detail}</p>}
                <button type="button" autoFocus className="mt-2 rounded-md bg-white px-5 py-2 text-base font-semibold text-slate-900 shadow" onClick={scanNext}>
                  Scan next
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <details className="max-w-md rounded-md border border-slate-200 bg-white p-3">
        <summary className="cursor-pointer text-sm font-medium text-slate-700">Paste a code instead</summary>
        <div className="mt-3 space-y-2">
          <textarea className={inputClass} rows={3} value={pasted} onChange={(e) => setPasted(e.target.value)} placeholder="v1...." />
          <button type="button" className={pasted.trim() ? primaryButton : secondaryButton} disabled={phase !== "scanning" || !pasted.trim()} onClick={() => void submit(pasted.trim())}>
            Check in
          </button>
        </div>
      </details>
    </div>
  );
};

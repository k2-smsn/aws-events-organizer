import { Maximize2, X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useEffect, useRef, useState } from "react";
import { useTicketCode } from "../api/queries";
import { errorMessage } from "../lib/format";
import { Button, ErrorBox, secondaryButton, Spinner } from "./ui";

// Keeps the phone's screen on while the full screen code shows, where the browser offers a wake lock. The browser drops
// the lock when the tab is hidden, so it is asked for again when the tab comes back. Without support the screen simply
// follows the phone's own setting.
const useWakeLock = (active: boolean) => {
  useEffect(() => {
    if (!active || !("wakeLock" in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const take = () => {
      if (document.visibilityState !== "visible") return;
      navigator.wakeLock
        .request("screen")
        .then((l) => {
          if (stopped) void l.release();
          else lock = l;
        })
        .catch(() => undefined); // refused, such as in battery saver: nothing to do
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", take);
      void lock?.release();
    };
  }, [active]);
};

// The code as big as the screen allows, on white, for the door. Escape or Close returns to the page.
const FullScreenCode = ({ code, open, onClose }: { code: string; open: boolean; onClose: () => void }) => {
  const ref = useRef<HTMLDialogElement>(null);
  useWakeLock(open);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      aria-label="Your ticket QR code, full screen"
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-white p-0 text-black backdrop:bg-black"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="flex h-full flex-col items-center justify-center gap-6 p-6">
        <QRCodeSVG value={code} size={512} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000" className="h-auto w-full max-w-[min(90vw,70vh)]" title="Your ticket QR code" />
        <p className="text-center text-sm text-black/70">Turn your screen brightness up if the scanner struggles.</p>
        <button type="button" onClick={onClose} className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-black/20 px-5 text-sm font-semibold text-black">
          <X className="h-4 w-4" aria-hidden="true" />
          Close
        </button>
      </div>
    </dialog>
  );
};

// The QR code of the viewer's own confirmed ticket. The text inside is signed by the API (the key never leaves the server);
// this only draws it. Black on white with a margin of 4 modules in light AND dark mode (bg-white, not bg-surface): phone
// cameras read inverted or tinted codes badly.
export const TicketQr = ({ eventId }: { eventId: string }) => {
  const { data, error, isPending, refetch } = useTicketCode(eventId);
  const [full, setFull] = useState(false);
  if (isPending) return <Spinner label="Loading your QR code..." />;
  if (error) {
    return (
      <div className="space-y-2">
        <ErrorBox>{errorMessage(error)}</ErrorBox>
        <button type="button" className={secondaryButton} onClick={() => void refetch()}>
          Try again
        </button>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <div className="inline-block rounded-2xl border border-line bg-white p-1 shadow-raised">
        <QRCodeSVG value={data.code} size={240} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000" title="Your ticket QR code" />
      </div>
      <p className="text-sm text-ink-muted">Show this code at the door. It works once, so please do not share it.</p>
      <Button variant="secondary" onClick={() => setFull(true)}>
        <Maximize2 className="h-4 w-4" aria-hidden="true" />
        Show full screen
      </Button>
      <FullScreenCode code={data.code} open={full} onClose={() => setFull(false)} />
    </div>
  );
};

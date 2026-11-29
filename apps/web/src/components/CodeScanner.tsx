import type QrScanner from "qr-scanner";
import { useEffect, useRef, useState } from "react";
import { cameraProblem } from "../lib/scan";
import { ErrorBox } from "./ui";

// The phone camera, reading QR codes. It reports every code it sees, many times a second while one stays in view:
// the page decides what to do with it (it ignores codes while a result is on screen).
// The scanner library is loaded only when this component is shown (it is a separate, small file).
export const CodeScanner = ({ onCode }: { onCode: (code: string) => void }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode; // always the latest handler, without restarting the camera
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let scanner: QrScanner | null = null;
    let stopped = false;
    void (async () => {
      try {
        const { default: Scanner } = await import("qr-scanner");
        if (stopped || !videoRef.current) return;
        scanner = new Scanner(videoRef.current, (result) => onCodeRef.current(result.data), {
          preferredCamera: "environment", // the back camera of a phone
          maxScansPerSecond: 8,
          highlightScanRegion: true,
          returnDetailedScanResult: true,
          onDecodeError: () => {}, // "no QR code in this picture" is normal, many times a second
        });
        await scanner.start();
      } catch (err) {
        if (!stopped) setProblem(cameraProblem(err));
      }
    })();
    return () => {
      stopped = true;
      scanner?.destroy(); // stops the camera and the worker
    };
  }, []);

  return (
    <div className="space-y-2">
      {problem && <ErrorBox>{problem}</ErrorBox>}
      <video ref={videoRef} muted playsInline className={`aspect-square w-full max-w-md rounded-lg bg-black object-cover ${problem ? "hidden" : ""}`} />
    </div>
  );
};

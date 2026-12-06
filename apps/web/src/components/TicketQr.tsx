import { QRCodeSVG } from "qrcode.react";
import { useTicketCode } from "../api/queries";
import { errorMessage } from "../lib/format";
import { ErrorBox, secondaryButton, Spinner } from "./ui";

// The QR code of the viewer's own confirmed ticket. The text inside is signed by the API (the key never leaves the server);
// this only draws it. Black on white with a margin of 4 modules in light AND dark mode (bg-white, not bg-surface): phone
// cameras read inverted or tinted codes badly.
export const TicketQr = ({ eventId }: { eventId: string }) => {
  const { data, error, isPending, refetch } = useTicketCode(eventId);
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
    <div className="space-y-2">
      <div className="inline-block rounded-lg border border-line bg-white">
        <QRCodeSVG value={data.code} size={240} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000" title="Your ticket QR code" />
      </div>
      <p className="text-sm text-ink-muted">Show this code at the door. It works once, so please do not share it.</p>
    </div>
  );
};

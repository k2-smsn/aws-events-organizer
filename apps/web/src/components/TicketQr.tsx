import { QRCodeSVG } from "qrcode.react";
import { useTicketCode } from "../api/queries";
import { errorMessage } from "../lib/format";
import { ErrorBox, secondaryButton, Spinner } from "./ui";

// The QR code of the viewer's own confirmed ticket. The text inside is signed by the API (the key never leaves the server);
// this only draws it. White background with a margin of 4 modules, so phone cameras can read it.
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
      <div className="inline-block rounded-md border border-slate-200 bg-white">
        <QRCodeSVG value={data.code} size={240} level="M" marginSize={4} bgColor="#ffffff" fgColor="#000000" title="Your ticket QR code" />
      </div>
      <p className="text-sm text-slate-600">Show this code at the door. It works once, so please do not share it.</p>
    </div>
  );
};

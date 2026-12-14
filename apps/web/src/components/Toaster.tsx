import { X } from "lucide-react";
import { dismissToast, useToast } from "../toast";

// Where toasts appear: bottom centre, above the phone's bottom bar. The live region is always in the page, so a screen
// reader announces each new message.
export const Toaster = () => {
  const toast = useToast();
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex justify-center px-4 md:bottom-6" role="status" aria-live="polite">
      {toast && (
        <div
          key={toast.id}
          className="toast-in pointer-events-auto flex items-center gap-3 rounded-xl bg-ink py-2.5 pl-4 pr-2 text-sm font-medium text-canvas shadow-lg"
        >
          {toast.text}
          <button type="button" onClick={dismissToast} aria-label="Dismiss" className="rounded-md p-1 opacity-70 hover:opacity-100">
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
};

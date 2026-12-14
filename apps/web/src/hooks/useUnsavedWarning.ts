import { useEffect } from "react";

// While a form has unsaved changes, the browser asks before the tab is closed or reloaded. A link inside the app is not
// stopped: the plain BrowserRouter offers no way to hold a navigation.
export const useUnsavedWarning = (dirty: boolean) => {
  useEffect(() => {
    if (!dirty) return;
    const ask = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = ""; // older browsers ask only when this is set
    };
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [dirty]);
};

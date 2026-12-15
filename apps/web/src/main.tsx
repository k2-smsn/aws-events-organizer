import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./auth/amplify"; // configures Amplify Auth once, before anything uses it
import { ApiError } from "./api/client";
import { AuthProvider } from "./auth/AuthContext";
import App from "./App";
import "./index.css";
import { shouldRetryRead } from "./lib/retry";
import { startTheme } from "./theme";

startTheme(); // keeps light or dark matching the person's choice and their device

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Network or server trouble and the API's shared rate limit (429) are asked again; other 4xx answers are not.
      retry: (failures, err) => shouldRetryRead(failures, err instanceof ApiError ? err.status : null),
    },
  },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <App />
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>
);

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./auth/amplify"; // configures Amplify Auth once, before anything uses it
import { ApiError } from "./api/client";
import { AuthProvider } from "./auth/AuthContext";
import App from "./App";
import "./index.css";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // A 4xx answer (not found, forbidden...) will not change by asking again; retry only network/server trouble.
      retry: (failures, err) => failures < 2 && !(err instanceof ApiError && err.status < 500),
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

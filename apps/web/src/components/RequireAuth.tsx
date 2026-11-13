import { Navigate, Outlet, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { Spinner } from "./ui";

// Wraps the pages that need a signed-in user. Signed-out visitors go to /sign-in and come back afterwards.
export const RequireAuth = () => {
  const { state } = useAuth();
  const location = useLocation();
  if (state.status === "loading") return <Spinner />;
  if (state.status === "signedOut") return <Navigate to="/sign-in" replace state={{ from: location.pathname + location.search }} />;
  return <Outlet />;
};

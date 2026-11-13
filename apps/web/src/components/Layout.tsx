import { Link, Outlet, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { secondaryButton } from "./ui";

// The frame around every page: top bar with the app name, and the signed-in user with a sign-out button.
export const Layout = () => {
  const { state, signOut } = useAuth();
  const navigate = useNavigate();

  const handleSignOut = async () => {
    await signOut();
    navigate("/sign-in");
  };

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-4 py-3">
          <Link to="/" className="text-lg font-semibold text-indigo-700">
            Org Events
          </Link>
          {state.status === "signedIn" && (
            <div className="flex items-center gap-3 text-sm">
              <span className="hidden text-slate-600 sm:inline">{state.email}</span>
              <button type="button" className={secondaryButton} onClick={() => void handleSignOut()}>
                Sign out
              </button>
            </div>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Outlet />
      </main>
    </div>
  );
};

import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { secondaryButton } from "./ui";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:text-slate-900"}`;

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
          <div className="flex items-center gap-3">
            <Link to="/" className="text-lg font-semibold text-indigo-700">
              Org Events
            </Link>
            {state.status === "signedIn" && (
              <nav className="flex items-center gap-1">
                <NavLink to="/" end className={navClass}>
                  Events
                </NavLink>
                <NavLink to="/tickets" className={navClass}>
                  My tickets
                </NavLink>
                <NavLink to="/orgs" className={navClass}>
                  Organizations
                </NavLink>
              </nav>
            )}
          </div>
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

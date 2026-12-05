import { Suspense, useState } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router";
import { useBellNotes, useMe, useMyMemberships } from "../api/queries";
import { useAuth } from "../auth/AuthContext";
import { bellBadge, bellLabel } from "../lib/notifications";
import { scanOrgIds } from "../lib/scan";
import { secondaryButton, Spinner } from "./ui";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `block rounded-md px-3 py-1.5 text-sm font-medium ${isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:text-slate-900"}`;

// The Scan link: only for people who may check in at least one org (read from their memberships).
const ScanLink = () => {
  const { data } = useMyMemberships();
  if (!data || scanOrgIds(data.memberships).length === 0) return null;
  return (
    <NavLink to="/scan" className={navClass}>
      Scan
    </NavLink>
  );
};

// The Admin link: only for the admin group (read from GET /me).
const AdminLink = () => {
  const { data } = useMe();
  if (!data?.groups.includes("admin")) return null;
  return (
    <NavLink to="/admin" className={navClass}>
      Admin
    </NavLink>
  );
};

// The page links. On a wide screen they sit in the top bar; on a phone they open under the menu button.
const NavLinks = () => (
  <>
    <NavLink to="/" end className={navClass}>
      Events
    </NavLink>
    <NavLink to="/tickets" className={navClass}>
      My tickets
    </NavLink>
    <NavLink to="/payments" className={navClass}>
      Payments
    </NavLink>
    <NavLink to="/orgs" className={navClass}>
      Organizations
    </NavLink>
    <ScanLink />
    <AdminLink />
  </>
);

// The bell: opens the inbox and shows how many of the newest notes are unread.
const Bell = () => {
  const { data } = useBellNotes();
  const badge = data ? bellBadge(data.unreadCount, data.nextCursor !== null) : null;
  return (
    <NavLink
      to="/inbox"
      aria-label={bellLabel(badge)}
      className={({ isActive }) => `relative rounded-md p-1.5 ${isActive ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:text-slate-900"}`}
    >
      <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
        <path
          strokeLinecap="round"
          strokeLinejoin="round"
          d="M15 17h5l-1.4-1.4A2 2 0 0 1 18 14.2V11a6 6 0 0 0-4-5.7V5a2 2 0 1 0-4 0v.3A6 6 0 0 0 6 11v3.2c0 .5-.2 1-.6 1.4L4 17h5m6 0v1a3 3 0 1 1-6 0v-1m6 0H9"
        />
      </svg>
      {badge && (
        <span className="absolute -right-1 -top-1 min-w-5 rounded-full bg-red-600 px-1 text-center text-xs font-semibold leading-5 text-white">
          {badge}
        </span>
      )}
    </NavLink>
  );
};

// The frame around every page: top bar with the app name, the page links, the bell and the signed-in user with a
// sign-out button.
export const Layout = () => {
  const { state, signOut } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuPath, setMenuPath] = useState(location.pathname);
  const signedIn = state.status === "signedIn";

  // Opening another page closes the phone menu.
  if (menuPath !== location.pathname) {
    setMenuPath(location.pathname);
    setMenuOpen(false);
  }

  const handleSignOut = async () => {
    await signOut();
    navigate("/sign-in");
  };

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-3">
            <Link to="/" className="text-lg font-semibold text-indigo-700">
              Org Events
            </Link>
            {signedIn && (
              <nav className="hidden items-center gap-1 sm:flex">
                <NavLinks />
              </nav>
            )}
          </div>
          {signedIn && (
            <div className="flex items-center gap-3 text-sm">
              <Bell />
              <span className="hidden text-slate-600 md:inline">{state.email}</span>
              <button type="button" className={`${secondaryButton} hidden sm:block`} onClick={() => void handleSignOut()}>
                Sign out
              </button>
              <button
                type="button"
                className="rounded-md p-1.5 text-slate-600 hover:text-slate-900 sm:hidden"
                aria-label={menuOpen ? "Close menu" : "Open menu"}
                aria-expanded={menuOpen}
                aria-controls="phone-menu"
                onClick={() => setMenuOpen((open) => !open)}
              >
                <svg className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
                  {menuOpen ? (
                    <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                  ) : (
                    <path strokeLinecap="round" d="M4 7h16M4 12h16M4 17h16" />
                  )}
                </svg>
              </button>
            </div>
          )}
        </div>
        {signedIn && menuOpen && (
          <nav id="phone-menu" className="space-y-1 border-t border-slate-200 px-4 py-3 sm:hidden">
            <NavLinks />
            <p className="px-3 pt-2 text-xs text-slate-500">{state.email}</p>
            <button type="button" className={`${secondaryButton} w-full`} onClick={() => void handleSignOut()}>
              Sign out
            </button>
          </nav>
        )}
      </header>
      <main className="mx-auto max-w-5xl px-4 py-6">
        <Suspense fallback={<Spinner />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
};

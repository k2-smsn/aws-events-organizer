import { Bell, CalendarDays, Ticket } from "lucide-react";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigationType } from "react-router";
import { useBellNotes } from "../api/queries";
import { useAuth } from "../auth/AuthContext";
import { bottomTabOf, initialOf, scrollsToTop, type BottomTab } from "../lib/nav";
import { bellBadge, bellLabel } from "../lib/notifications";
import { ThemeSwitch } from "./ThemeSwitch";
import { Toaster } from "./Toaster";
import { Skeleton } from "./ui";
import { useCanScan, useIsAdmin } from "../hooks/useAccess";

// The app's name with its mark. Links to the events feed.
const Brand = () => (
  <Link to="/" className="flex items-center gap-2 text-lg font-semibold tracking-tight text-ink">
    <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-brand bg-linear-to-br from-white/25 to-transparent text-on-fill shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_2px_6px_-1px_color-mix(in_oklab,var(--brand)_55%,transparent)]">
      <Ticket className="h-4.5 w-4.5" aria-hidden="true" />
    </span>
    Org Events
  </Link>
);

const topLinkClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-xl px-3 py-2 text-sm font-medium transition-colors duration-150 ${isActive ? "bg-brand-soft text-brand-ink shadow-highlight" : "text-ink-muted hover:bg-subtle hover:text-ink"}`;

// The page links in the top bar on a wide screen (on a phone they live in the bottom bar and on the Me page).
const TopLinks = () => {
  const canScan = useCanScan();
  const isAdmin = useIsAdmin();
  return (
    <nav className="hidden items-center gap-1 md:flex" aria-label="Main">
      <NavLink to="/" end className={topLinkClass}>
        Events
      </NavLink>
      <NavLink to="/tickets" className={topLinkClass}>
        My tickets
      </NavLink>
      <NavLink to="/payments" className={topLinkClass}>
        Payments
      </NavLink>
      <NavLink to="/orgs" className={topLinkClass}>
        Organizations
      </NavLink>
      {canScan && (
        <NavLink to="/scan" className={topLinkClass}>
          Scan
        </NavLink>
      )}
      {isAdmin && (
        <NavLink to="/admin" className={topLinkClass}>
          Admin
        </NavLink>
      )}
    </nav>
  );
};

// How many of the newest notes are unread, as the small red count, or null when there is none to show.
const useBell = () => {
  const { data } = useBellNotes();
  const badge = data ? bellBadge(data.unreadCount, data.nextCursor !== null) : null;
  return { badge, label: bellLabel(badge) };
};

const Count = ({ badge }: { badge: string }) => (
  <span className="absolute -right-1.5 -top-1.5 min-w-5 rounded-full bg-danger px-1 text-center text-xs font-semibold leading-5 text-on-fill shadow-[0_0_0_2px_var(--surface)]">{badge}</span>
);

// The bell in the top bar on a wide screen: opens the inbox.
const TopBell = () => {
  const { badge, label } = useBell();
  return (
    <NavLink
      to="/inbox"
      aria-label={label}
      className={({ isActive }) => `relative rounded-xl p-2 transition-colors duration-150 ${isActive ? "bg-brand-soft text-brand-ink" : "text-ink-muted hover:bg-subtle hover:text-ink"}`}
    >
      <Bell className="h-5 w-5" aria-hidden="true" />
      {badge && <Count badge={badge} />}
    </NavLink>
  );
};

// The round account button: opens the Me page (payments, orgs, light or dark, sign out).
const AccountButton = ({ email }: { email: string }) => (
  <NavLink
    to="/me"
    aria-label={`Your account (${email})`}
    title={email}
    className={({ isActive }) =>
      `flex h-9 w-9 items-center justify-center rounded-full text-sm font-semibold ring-2 ring-surface transition-colors duration-150 shadow-card ${isActive ? "bg-brand text-on-fill" : "bg-brand-soft text-brand-ink hover:bg-brand hover:text-on-fill"}`
    }
  >
    {initialOf(email)}
  </NavLink>
);

const BottomItem = ({ to, tab, active, label, ariaLabel, icon, badge }: { to: string; tab: BottomTab; active: BottomTab | null; label: string; ariaLabel?: string; icon: ReactNode; badge?: string | null }) => (
  <Link
    to={to}
    aria-label={ariaLabel}
    aria-current={active === tab ? "page" : undefined}
    className={`flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium transition-colors duration-150 ${active === tab ? "text-brand-ink" : "text-ink-muted"}`}
  >
    <span className={`relative flex h-8 w-14 items-center justify-center rounded-full transition-colors duration-150 ${active === tab ? "bg-brand-soft" : ""}`}>
      {icon}
      {badge && <Count badge={badge} />}
    </span>
    {label}
  </Link>
);

// The phone's bottom bar: the four places a student goes most. Hidden on a wide screen.
const BottomBar = ({ email }: { email: string }) => {
  const active = bottomTabOf(useLocation().pathname);
  const { badge, label } = useBell();
  const iconClass = "h-6 w-6";
  return (
    <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-line/70 bg-surface/80 pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.15)] backdrop-blur-xl backdrop-saturate-150 md:hidden" aria-label="Main">
      <div className="mx-auto flex max-w-md">
        <BottomItem to="/" tab="events" active={active} label="Events" icon={<CalendarDays className={iconClass} aria-hidden="true" />} />
        <BottomItem to="/tickets" tab="tickets" active={active} label="Tickets" icon={<Ticket className={iconClass} aria-hidden="true" />} />
        <BottomItem to="/inbox" tab="inbox" active={active} label="Inbox" ariaLabel={label} icon={<Bell className={iconClass} aria-hidden="true" />} badge={badge} />
        <BottomItem
          to="/me"
          tab="me"
          active={active}
          label="Me"
          icon={<span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-soft text-xs font-semibold text-brand-ink">{initialOf(email)}</span>}
        />
      </div>
    </nav>
  );
};

// A new page starts at the top, so an event opened from far down the list does not open halfway down. Back and forward
// keep the place the browser remembers (see scrollsToTop).
const useScrollToTop = () => {
  const { pathname } = useLocation();
  const kind = useNavigationType();
  const last = useRef(pathname);
  useEffect(() => {
    if (scrollsToTop(last.current, pathname, kind)) window.scrollTo(0, 0);
    last.current = pathname;
  }, [pathname, kind]);
};

// Whether the page has scrolled away from the top, so the header can cast a shadow over what slides under it.
const useScrolled = () => {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const check = () => setScrolled(window.scrollY > 4);
    check();
    window.addEventListener("scroll", check, { passive: true });
    return () => window.removeEventListener("scroll", check);
  }, []);
  return scrolled;
};

// The frame around every page. Signed in: the top bar (links, light/dark, bell and account on a wide screen) and the
// bottom bar on a phone. Signed out (the sign-in page): only the name and the light/dark switch.
export const Layout = () => {
  const { state } = useAuth();
  const signedIn = state.status === "signedIn";
  useScrollToTop();
  const scrolled = useScrolled();
  const { pathname } = useLocation();

  return (
    <div className="min-h-screen">
      <header
        className={`sticky top-0 z-20 border-b bg-surface/75 backdrop-blur-xl backdrop-saturate-150 transition-[box-shadow,border-color] duration-200 ${scrolled ? "border-line/80 shadow-card" : "border-transparent"}`}
      >
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4">
          <div className="flex items-center gap-6">
            <Brand />
            {signedIn && <TopLinks />}
          </div>
          <div className={`items-center gap-2 ${signedIn ? "hidden md:flex" : "flex"}`}>
            <ThemeSwitch compact />
            {signedIn && <TopBell />}
            {signedIn && <AccountButton email={state.email} />}
          </div>
        </div>
      </header>
      <main className={`mx-auto max-w-5xl px-4 py-6 ${signedIn ? "pb-28 md:pb-6" : ""}`}>
        <Suspense fallback={<Skeleton lines={4} />}>
          {/* Keyed on the path, so each new page fades in. A change of only the query, such as an org tab, does not. */}
          <div key={pathname} className="page-in">
            <Outlet />
          </div>
        </Suspense>
      </main>
      {signedIn && <BottomBar email={state.email} />}
      <Toaster />
    </div>
  );
};

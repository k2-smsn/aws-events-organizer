import { BadgeCheck, CalendarDays, QrCode, Ticket } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { Button, Card, ErrorBox, Field, inputClass, Notice, PasswordField, Skeleton } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { errorMessage } from "../lib/format";

// The public demo accounts. There is no sign up, and the demo reset makes these again twice a day. Clicking one fills in
// its email. The shared password is in the README, not in the app.
const DEMO_ACCOUNTS = [
  { email: "admin@example.com", who: "Admin", does: "Creates orgs, picks Directors, deactivates orgs" },
  { email: "director@example.com", who: "Ben, Director", does: "Runs both demo orgs: members, roles, events, settings" },
  { email: "officer@example.com", who: "Carla, Events Officer", does: "Coding Guild events and check-in" },
  { email: "student@example.com", who: "Dan, member", does: "Has a ticket for today's Open Lab" },
  { email: "student2@example.com", who: "Ella, new student", does: "Apply, claim and pay" },
];

// The left half of the sign-in page on a wide screen: what the app is, in the brand colour. Hidden on a phone, where
// the form comes first.
const BrandPanel = () => (
  <aside className="relative hidden overflow-hidden rounded-3xl bg-brand bg-linear-to-br from-white/10 to-black/10 p-10 text-on-fill shadow-raised lg:flex lg:min-h-[36rem] lg:flex-col lg:justify-between">
    <span className="absolute -right-24 -top-24 h-72 w-72 rounded-full bg-white/10 blur-2xl" aria-hidden="true" />
    <span className="absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-black/10 blur-3xl" aria-hidden="true" />
    <div className="relative flex items-center gap-3 text-lg font-semibold">
      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 shadow-[inset_0_1px_0_rgb(255_255_255/0.3)] ring-1 ring-white/20">
        <Ticket className="h-5 w-5" aria-hidden="true" />
      </span>
      Org Events
    </div>
    <div className="relative space-y-6">
      <p className="text-3xl font-semibold leading-tight tracking-tight">Every event, ticket and membership of your campus orgs, in one place.</p>
      <ul className="space-y-3 text-sm">
        {[
          { icon: CalendarDays, text: "Find what is on this week" },
          { icon: QrCode, text: "Get in with one QR code at the door" },
          { icon: BadgeCheck, text: "Join an org and pay its fee online" },
        ].map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-3">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/15 ring-1 ring-white/20">
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
            {text}
          </li>
        ))}
      </ul>
    </div>
    <p className="relative text-xs opacity-80">A portfolio demo. The demo data resets twice a day.</p>
  </aside>
);

export const SignInPage = () => {
  const { state, signIn } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  usePageTitle("Sign in");

  if (state.status === "loading") return <Skeleton lines={4} />;
  if (state.status === "signedIn") return <Navigate to={from} replace />;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email.trim(), password); // on success the state changes and the redirect above runs
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-md pt-2 sm:pt-8 lg:grid lg:max-w-none lg:grid-cols-[1fr_26rem] lg:items-start lg:gap-12 lg:pt-4">
      <BrandPanel />
      <div className="space-y-6 lg:pt-6">
        <div className="text-center">
          <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand bg-linear-to-br from-white/25 to-transparent text-on-fill shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_6px_16px_-4px_color-mix(in_oklab,var(--brand)_55%,transparent)]">
            <Ticket className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">Welcome back</h1>
          <p className="mt-1 text-sm text-ink-muted">Events, tickets and memberships for student orgs.</p>
        </div>

        {state.status === "signedOut" && state.notice && <Notice tone="success">{state.notice}</Notice>}

        <Card>
          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {error && <ErrorBox>{error}</ErrorBox>}
            <Field label="Email">
              <input className={inputClass} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
            </Field>
            <PasswordField label="Password" value={password} onChange={setPassword} inputRef={passwordRef} />
            <Button type="submit" className="w-full" busy={busy} busyLabel="Signing in...">
              Sign in
            </Button>
          </form>
        </Card>

        <section aria-labelledby="demo-accounts">
          <h2 id="demo-accounts" className="text-sm font-semibold text-ink">
            Try a demo account
          </h2>
          <p className="mt-0.5 text-xs text-ink-muted">Tap one to fill in its email, then type the password from the README.</p>
          <ul className="mt-3 space-y-2">
            {DEMO_ACCOUNTS.map((a) => (
              <li key={a.email}>
                <button
                  type="button"
                  onClick={() => {
                    setEmail(a.email);
                    passwordRef.current?.focus(); // the email is filled in, so the password is next
                  }}
                  aria-pressed={email === a.email}
                  className={`w-full rounded-xl border px-4 py-2.5 text-left shadow-card transition-[background-color,border-color,transform] duration-150 active:translate-y-px ${email === a.email ? "border-brand bg-brand-soft" : "border-line/80 bg-surface hover:border-brand/30 hover:bg-subtle"}`}
                >
                  <span className="block text-sm font-medium text-ink">{a.who}</span>
                  <span className="block text-xs text-ink-muted">
                    {a.email} - {a.does}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <p className="mt-3 text-center text-xs text-ink-muted">The demo resets itself at 00:00 and 12:00 Philippine time.</p>
        </section>
      </div>
    </div>
  );
};

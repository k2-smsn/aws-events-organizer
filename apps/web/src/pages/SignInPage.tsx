import { Ticket } from "lucide-react";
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
    <div className="mx-auto max-w-md space-y-6 pt-2 sm:pt-8">
      <div className="text-center">
        <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-brand text-on-fill">
          <Ticket className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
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
                className={`w-full rounded-lg border px-4 py-2.5 text-left transition-colors ${email === a.email ? "border-brand bg-brand-soft" : "border-line bg-surface hover:bg-subtle"}`}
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
  );
};

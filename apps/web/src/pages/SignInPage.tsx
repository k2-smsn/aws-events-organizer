import { useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { ErrorBox, inputClass, primaryButton, Spinner } from "../components/ui";
import { errorMessage } from "../lib/format";

// The public demo accounts (Step 12j: there is no sign-up; the demo reset recreates these twice a day). Clicking one fills in
// its email. The shared password is in the README, not in the app.
const DEMO_ACCOUNTS = [
  { email: "admin@example.com", does: "Global admin: creates orgs, picks Directors, deactivates orgs" },
  { email: "director@example.com", does: "Director of both demo orgs: members, roles, events, settings" },
  { email: "officer@example.com", does: "Events Officer of the Coding Guild: events and check-in" },
  { email: "student@example.com", does: "Member with a ticket for today's Open Lab" },
  { email: "student2@example.com", does: "New student: apply, claim and pay" },
];

export const SignInPage = () => {
  const { state, signIn } = useAuth();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from ?? "/";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === "loading") return <Spinner />;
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
    <div className="mx-auto max-w-sm">
      <h1 className="mb-4 text-2xl font-semibold">Sign in</h1>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error && <ErrorBox>{error}</ErrorBox>}
        <label className="block text-sm font-medium">
          Email
          <input className={`${inputClass} mt-1`} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input className={`${inputClass} mt-1`} type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </label>
        <button type="submit" className={`${primaryButton} w-full`} disabled={busy}>
          {busy ? "Signing in..." : "Sign in"}
        </button>
      </form>
      <div className="mt-6 text-sm text-slate-600">
        <p className="font-medium text-slate-800">Demo accounts (the password is in the README)</p>
        <ul className="mt-2 space-y-1">
          {DEMO_ACCOUNTS.map((a) => (
            <li key={a.email}>
              <button type="button" className="font-medium text-indigo-700 hover:underline" onClick={() => setEmail(a.email)}>
                {a.email}
              </button>{" "}
              - {a.does}
            </li>
          ))}
        </ul>
        <p className="mt-2">The demo resets itself at 00:00 and 12:00 Philippine time.</p>
      </div>
    </div>
  );
};

import { useState, type FormEvent } from "react";
import { Link, Navigate } from "react-router";
import { useAuth } from "../auth/AuthContext";
import { ErrorBox, inputClass, primaryButton, Spinner } from "../components/ui";
import { errorMessage } from "../lib/format";

export const SignUpPage = () => {
  const { state, signUp } = useAuth();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (state.status === "loading") return <Spinner />;
  if (state.status === "signedIn") return <Navigate to="/" replace />;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signUp(name.trim(), email.trim(), password); // creates the account, then signs in
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-sm">
      <h1 className="mb-4 text-2xl font-semibold">Create an account</h1>
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error && <ErrorBox>{error}</ErrorBox>}
        <label className="block text-sm font-medium">
          Name
          <input className={`${inputClass} mt-1`} type="text" autoComplete="name" required value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="block text-sm font-medium">
          Email
          <input className={`${inputClass} mt-1`} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label className="block text-sm font-medium">
          Password
          <input className={`${inputClass} mt-1`} type="password" autoComplete="new-password" minLength={8} required value={password} onChange={(e) => setPassword(e.target.value)} />
          <span className="mt-1 block text-xs font-normal text-slate-500">At least 8 characters, with an uppercase letter, a lowercase letter and a number.</span>
        </label>
        <button type="submit" className={`${primaryButton} w-full`} disabled={busy}>
          {busy ? "Creating account..." : "Sign up"}
        </button>
      </form>
      <p className="mt-4 text-sm text-slate-600">
        Already have an account?{" "}
        <Link to="/sign-in" className="font-medium text-indigo-700 hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
};

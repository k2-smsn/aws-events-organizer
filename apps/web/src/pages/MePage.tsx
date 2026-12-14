import { ChevronRight, CreditCard, LogOut, ScanLine, ShieldCheck, Trash2, Users } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router";
import { useDeleteAccount } from "../api/mutations";
import { useAuth } from "../auth/AuthContext";
import { DeletionProblem } from "../components/DeletionProblem";
import { ThemeSwitch } from "../components/ThemeSwitch";
import { AskDialog, Button, Card, PageHeader } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { useCanScan, useIsAdmin } from "../hooks/useAccess";
import { ACCOUNT_DELETED_NOTICE, deleteAccountConfirm } from "../lib/account";

const Row = ({ to, icon, title, hint }: { to: string; icon: ReactNode; title: string; hint: string }) => (
  <li>
    <Link to={to} className="flex min-h-14 items-center gap-3 px-4 py-3 transition-colors hover:bg-subtle">
      <span className="text-brand">{icon}</span>
      <span className="flex-1">
        <span className="block text-sm font-medium text-ink">{title}</span>
        <span className="block text-xs text-ink-muted">{hint}</span>
      </span>
      <ChevronRight className="h-4 w-4 text-ink-muted" aria-hidden="true" />
    </Link>
  </li>
);

// The account page, the Me tab on a phone and the round button on a wide screen: the pages that are not in the phone's
// bottom bar, light or dark, sign out, and delete the account.
export const MePage = () => {
  usePageTitle("Me");
  const { state, signOut } = useAuth();
  const navigate = useNavigate();
  const canScan = useCanScan();
  const isAdmin = useIsAdmin();
  const iconClass = "h-5 w-5";

  const handleSignOut = async () => {
    await signOut();
    navigate("/sign-in");
  };

  return (
    <div className="mx-auto max-w-lg space-y-5">
      <PageHeader title="Me" subtitle={state.status === "signedIn" ? state.email : undefined} />
      <Card flush>
        <ul className="divide-y divide-line">
          <Row to="/payments" icon={<CreditCard className={iconClass} aria-hidden="true" />} title="Payments" hint="What you paid, and refunds" />
          <Row to="/orgs" icon={<Users className={iconClass} aria-hidden="true" />} title="Organizations" hint="Join an org, or manage yours" />
          {canScan && <Row to="/scan" icon={<ScanLine className={iconClass} aria-hidden="true" />} title="Scan tickets" hint="Check people in at the door" />}
          {isAdmin && <Row to="/admin" icon={<ShieldCheck className={iconClass} aria-hidden="true" />} title="Admin" hint="Orgs, Directors and accounts" />}
        </ul>
      </Card>
      <Card>
        <p className="mb-3 text-sm font-medium text-ink">Appearance</p>
        <ThemeSwitch />
        <p className="mt-2 text-xs text-ink-muted">Saved on this device only.</p>
      </Card>
      <Button variant="secondary" className="w-full" onClick={() => void handleSignOut()}>
        <LogOut className="h-4 w-4" aria-hidden="true" />
        Sign out
      </Button>
      {!isAdmin && <DeleteAccount />}
    </div>
  );
};

// Delete account asks first, and a refusal lists every reason. A deletion signs out on this device, where only the local
// tokens are cleared because the Cognito user is gone, and the sign in page says it. The notice rides on the signed out
// state, because this page is already gone when the sign out finishes and cannot navigate. Not shown to an admin, because
// the API refuses admin accounts.
const DeleteAccount = () => {
  const { signOut } = useAuth();
  const remove = useDeleteAccount();
  const [asking, setAsking] = useState(false);

  const confirm = () =>
    remove.mutate(undefined, {
      onSuccess: () => signOut(ACCOUNT_DELETED_NOTICE),
      onSettled: () => setAsking(false),
    });

  return (
    <Card>
      <p className="text-sm font-medium text-ink">Delete account</p>
      <p className="mt-1 text-xs text-ink-muted">Ends your memberships and removes your tickets and inbox. Not possible while money is still on its way to you.</p>
      {remove.error && (
        <div className="mt-3">
          <DeletionProblem error={remove.error} who="Your" />
        </div>
      )}
      <Button variant="danger" className="mt-3" onClick={() => setAsking(true)}>
        <Trash2 className="h-4 w-4" aria-hidden="true" />
        Delete account
      </Button>
      <AskDialog text={asking ? deleteAccountConfirm : null} busy={remove.isPending} onConfirm={confirm} onClose={() => setAsking(false)} />
    </Card>
  );
};

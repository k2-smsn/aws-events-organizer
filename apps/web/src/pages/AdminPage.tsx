import { Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useCreateOrg, useDeleteUser, useSetDirector, useSetOrgStatus } from "../api/mutations";
import { useMe, useOrgs } from "../api/queries";
import type { Org } from "../api/types";
import { DeletionProblem } from "../components/DeletionProblem";
import { OrgLogo } from "../components/OrgLogo";
import { AskDialog, Badge, Button, Card, ErrorBox, Field, inputClass, Notice, PageHeader, Section, Skeleton } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { deleteUserConfirm, deleteUserResultText } from "../lib/account";
import {
  deactivateConfirm,
  deactivateReasonError,
  deactivateResultText,
  directorEmailError,
  directorResultText,
  EMPTY_ORG_FORM,
  newOrgBody,
  type NewOrgForm,
  userEmailError,
} from "../lib/admin";
import { errorMessage, formatDateTime } from "../lib/format";
import { isInactive } from "../lib/orgs";

// /admin: create orgs, name each org's Director, deactivate or reactivate an org, and delete a user's account.
// Admins stay out of org internals, because everything else about an org is done by its Director and officers. The API
// refuses non admins with 403, and the page says so first.
export const AdminPage = () => {
  usePageTitle("Admin");
  const me = useMe();
  const orgs = useOrgs();
  if (me.isPending || orgs.isPending) return <Skeleton lines={6} />;
  if (me.error || orgs.error) return <ErrorBox>{errorMessage(me.error ?? orgs.error)}</ErrorBox>;
  if (!me.data.groups.includes("admin")) return <ErrorBox>This page is for admins only.</ErrorBox>;

  return (
    <div className="space-y-6">
      <PageHeader title="Admin" subtitle="Create orgs, name their Directors, deactivate orgs and delete accounts." />
      <NewOrg />
      <section className="space-y-3">
        <div>
          <h2 className="text-lg font-semibold text-ink">Organizations and their Directors</h2>
          <p className="mt-1 text-sm text-ink-muted">
            The Director runs the org and holds every permission. Naming a new Director removes the role from the previous one, who stays a member.
          </p>
        </div>
        <ul className="space-y-3">
          {orgs.data.orgs.map((org) => (
            <DirectorRow key={org.orgId} org={org} />
          ))}
        </ul>
      </section>
      <DeleteUser />
    </div>
  );
};

const NewOrg = () => {
  const create = useCreateOrg();
  const [form, setForm] = useState<NewOrgForm>(EMPTY_ORG_FORM);
  const [problem, setProblem] = useState<string | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const set = (key: keyof NewOrgForm) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = newOrgBody(form);
    if (!body.ok) return setProblem(body.error);
    setProblem(null);
    setCreated(null);
    create.mutate(body.value, {
      onSuccess: () => {
        setCreated(body.value.name);
        setForm(EMPTY_ORG_FORM);
      },
    });
  };

  return (
    <Section title="New organization">
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name" hint="2 to 80 characters, unique.">
          <input className={inputClass} value={form.name} onChange={set("name")} minLength={2} maxLength={80} required />
        </Field>
        <Field label="Description" hint="Optional, up to 500 characters.">
          <textarea className={inputClass} rows={3} value={form.description} onChange={set("description")} maxLength={500} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Applications open (PHT)" hint="Empty = open now. Until then only its officers see the org.">
            <input type="datetime-local" className={inputClass} value={form.opensAt} onChange={set("opensAt")} />
          </Field>
          <Field label="Applications close (PHT)" hint="Empty = no closing date.">
            <input type="datetime-local" className={inputClass} value={form.closesAt} onChange={set("closesAt")} />
          </Field>
        </div>
        {(problem || create.error) && <ErrorBox>{problem ?? errorMessage(create.error)}</ErrorBox>}
        {created && <Notice tone="success">{created} was created. Name its Director below.</Notice>}
        <Button type="submit" busy={create.isPending} busyLabel="Saving...">
          Create organization
        </Button>
      </form>
    </Section>
  );
};

const DirectorRow = ({ org }: { org: Org }) => {
  const setDirector = useSetDirector();
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const bad = directorEmailError(email);
    setProblem(bad);
    setResult(null);
    if (bad) return;
    const clean = email.trim();
    setDirector.mutate({ orgId: org.orgId, email: clean }, { onSuccess: (r) => setResult(directorResultText(clean, r.changed)) });
  };

  return (
    <li>
      <Card className="space-y-3">
        <div className="flex items-center gap-3">
          <OrgLogo org={org} size="h-10 w-10" />
          <Link to={`/orgs/${encodeURIComponent(org.orgId)}`} className="font-medium text-brand hover:underline">
            {org.name}
          </Link>
          {isInactive(org) && <Badge>Inactive</Badge>}
        </div>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <Field label="New Director's email">
              <input type="email" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" required />
            </Field>
          </div>
          <Button type="submit" variant="secondary" busy={setDirector.isPending} busyLabel="Saving...">
            Set Director
          </Button>
        </form>
        {(problem || setDirector.error) && <ErrorBox>{problem ?? errorMessage(setDirector.error)}</ErrorBox>}
        {result && <Notice tone="success">{result}</Notice>}
        <OrgStatusControls org={org} />
      </Card>
    </li>
  );
};

// Deactivate (asks for the reason ticket holders will read, then confirms in a dialog) or Reactivate. After a deactivation
// whose recalls did not all go through, the form stays so the admin can press Deactivate again.
const OrgStatusControls = ({ org }: { org: Org }) => {
  const change = useSetOrgStatus();
  const [reason, setReason] = useState("");
  const [asking, setAsking] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<{ text: string; unfinished: boolean } | null>(null);
  const inactive = isInactive(org);

  const ask = (e: FormEvent) => {
    e.preventDefault();
    const bad = deactivateReasonError(reason);
    setProblem(bad);
    setResult(null);
    if (!bad) setAsking(true);
  };

  const deactivate = () =>
    change.mutate(
      { orgId: org.orgId, reason: reason.trim() },
      {
        onSuccess: (r) => {
          const counts = r as { recalled: number; failed: number };
          setResult({ text: deactivateResultText(org.name, counts), unfinished: counts.failed > 0 });
          setReason("");
        },
        onSettled: () => setAsking(false),
      }
    );

  const reactivate = () => {
    setProblem(null);
    setResult(null);
    change.mutate({ orgId: org.orgId }, { onSuccess: () => setResult({ text: `${org.name} is active again.`, unfinished: false }) });
  };

  return (
    <div className="space-y-2 border-t border-line pt-3">
      {inactive && (
        <p className="text-sm text-ink-muted">
          Inactive since {org.deactivatedAt ? formatDateTime(org.deactivatedAt) : "?"}
          {org.deactivateReason ? `: ${org.deactivateReason}` : "."}
        </p>
      )}
      {(!inactive || result?.unfinished) && (
        <form onSubmit={ask} className="flex flex-wrap items-end gap-2">
          <div className="min-w-56 flex-1">
            <Field label="Reason for deactivating" hint="5 to 500 characters. Ticket holders of recalled events see it.">
              <input className={inputClass} value={reason} onChange={(e) => setReason(e.target.value)} minLength={5} maxLength={500} required />
            </Field>
          </div>
          <Button type="submit" variant="danger" disabled={change.isPending}>
            Deactivate
          </Button>
        </form>
      )}
      {inactive && (
        <Button variant="secondary" busy={change.isPending} busyLabel="Saving..." onClick={reactivate}>
          Reactivate
        </Button>
      )}
      {(problem || change.error) && <ErrorBox>{problem ?? errorMessage(change.error)}</ErrorBox>}
      {result && <Notice tone={result.unfinished ? "warning" : "success"}>{result.text}</Notice>}
      <AskDialog text={asking ? deactivateConfirm(org.name) : null} busy={change.isPending} onConfirm={deactivate} onClose={() => setAsking(false)} />
    </div>
  );
};

// Delete a user's account by the email they sign in with. The API lists every reason it refuses, such as money still on its
// way, a Director, an admin or a shared demo account. The answer of a deletion says what happened to their tickets and memberships.
const DeleteUser = () => {
  const remove = useDeleteUser();
  const [email, setEmail] = useState("");
  const [asking, setAsking] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<string | null>(null);

  const ask = (e: FormEvent) => {
    e.preventDefault();
    const bad = userEmailError(email);
    setProblem(bad);
    setResult(null);
    remove.reset();
    if (!bad) setAsking(email.trim().toLowerCase());
  };

  const confirm = () => {
    if (!asking) return;
    const target = asking;
    remove.mutate(target, {
      onSuccess: (r) => {
        setResult(deleteUserResultText(target, r));
        setEmail("");
      },
      onSettled: () => setAsking(null),
    });
  };

  return (
    <Section title="Delete a user">
      <p className="text-sm text-ink-muted">
        Deletes the account and signs them out for good. Refused while money can still move for them, for a Director, and for admin and demo accounts.
      </p>
      <form onSubmit={ask} className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <Field label="Their email">
            <input type="email" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" required />
          </Field>
        </div>
        <Button type="submit" variant="danger" disabled={remove.isPending}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
          Delete user
        </Button>
      </form>
      {problem && <ErrorBox>{problem}</ErrorBox>}
      {remove.error && <DeletionProblem error={remove.error} who="This" />}
      {result && <Notice tone="success">{result}</Notice>}
      <AskDialog text={asking ? deleteUserConfirm(asking) : null} busy={remove.isPending} onConfirm={confirm} onClose={() => setAsking(null)} />
    </Section>
  );
};

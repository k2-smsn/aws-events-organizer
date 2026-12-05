import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { useCreateOrg, useSetDirector } from "../api/mutations";
import { useMe, useOrgs } from "../api/queries";
import type { Org } from "../api/types";
import { OrgLogo } from "../components/OrgLogo";
import { ErrorBox, Field, inputClass, primaryButton, secondaryButton, Spinner } from "../components/ui";
import { directorEmailError, directorResultText, EMPTY_ORG_FORM, newOrgBody, type NewOrgForm } from "../lib/admin";
import { errorMessage } from "../lib/format";

// /admin: create orgs and name each org's Director. Admins stay out of org internals: everything else about an org is
// done by its Director and officers. The API refuses non-admins (403); the page says so first.
export const AdminPage = () => {
  const me = useMe();
  const orgs = useOrgs();
  if (me.isPending || orgs.isPending) return <Spinner />;
  if (me.error || orgs.error) return <ErrorBox>{errorMessage(me.error ?? orgs.error)}</ErrorBox>;
  if (!me.data.groups.includes("admin")) return <ErrorBox>This page is for admins only.</ErrorBox>;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Admin</h1>
      <NewOrg />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Organizations and their Directors</h2>
        <p className="text-sm text-slate-600">
          The Director runs the org and holds every permission. Naming a new Director removes the role from the previous one, who stays a member.
        </p>
        <ul className="space-y-3">
          {orgs.data.orgs.map((org) => (
            <DirectorRow key={org.orgId} org={org} />
          ))}
        </ul>
      </section>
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
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-lg font-semibold">New organization</h2>
      <Field label="Name" hint="2 to 80 characters, unique.">
        <input className={inputClass} value={form.name} onChange={set("name")} maxLength={80} />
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
      {created && (
        <p className="text-sm text-green-700" role="status">
          {created} was created. Name its Director below.
        </p>
      )}
      <button type="submit" className={primaryButton} disabled={create.isPending}>
        {create.isPending ? "Saving..." : "Create organization"}
      </button>
    </form>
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
    <li className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-center gap-3">
        <OrgLogo org={org} size="h-10 w-10" />
        <Link to={`/orgs/${encodeURIComponent(org.orgId)}`} className="font-medium text-indigo-700 hover:underline">
          {org.name}
        </Link>
      </div>
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <Field label="New Director's email">
            <input type="email" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" />
          </Field>
        </div>
        <button type="submit" className={secondaryButton} disabled={setDirector.isPending}>
          {setDirector.isPending ? "Saving..." : "Set Director"}
        </button>
      </form>
      {(problem || setDirector.error) && <ErrorBox>{problem ?? errorMessage(setDirector.error)}</ErrorBox>}
      {result && (
        <p className="text-sm text-green-700" role="status">
          {result}
        </p>
      )}
    </li>
  );
};

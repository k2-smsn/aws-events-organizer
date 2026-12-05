import { useState, type FormEvent } from "react";
import { useUpdateOrg } from "../../api/mutations";
import type { Org } from "../../api/types";
import { ImagePicker } from "../../components/ImagePicker";
import { ErrorBox, Field, inputClass, primaryButton } from "../../components/ui";
import { LOGO_MAX_SIDE } from "../../lib/images";
import { actionError, settingsChanges, settingsForm, type SettingsForm } from "../../lib/org-page";

// The org's settings (org.settings.edit). Only changed fields are sent. Times are Philippine time.
// The key makes the form start again from the saved values after a save (the org list reloads).
export const SettingsTab = ({ org }: { org: Org }) => (
  <div className="space-y-4">
    <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      <h2 className="text-lg font-semibold">Logo</h2>
      <ImagePicker
        base={`/orgs/${encodeURIComponent(org.orgId)}/logo`}
        url={org.logoUrl}
        refresh={[["orgs"]]}
        previewClass="h-24 w-24"
        maxSide={LOGO_MAX_SIDE}
        hint="PNG, JPEG or WebP, at least 64 pixels a side. Big pictures are made smaller before upload. A square picture fits best."
      />
    </section>
    <SettingsEditor key={JSON.stringify(settingsForm(org))} org={org} />
  </div>
);

const SettingsEditor = ({ org }: { org: Org }) => {
  const [form, setForm] = useState<SettingsForm>(() => settingsForm(org));
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const update = useUpdateOrg(org.orgId);
  const set = (field: keyof SettingsForm) => (e: { target: { value: string } }) => {
    setSaved(false);
    setForm((f) => ({ ...f, [field]: e.target.value }));
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const changes = settingsChanges(org, form);
    if (!changes.ok) return setProblem(changes.error);
    setProblem(null);
    update.mutate(changes.body, { onSuccess: () => setSaved(true) });
  };

  return (
    <form onSubmit={submit} className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
      <Field label="Name">
        <input className={inputClass} value={form.name} onChange={set("name")} maxLength={80} required />
      </Field>
      <Field label="Description" hint="Up to 500 characters.">
        <textarea className={inputClass} rows={4} value={form.description} onChange={set("description")} maxLength={500} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Applications open (PHT)" hint="Empty = open now.">
          <input type="datetime-local" className={inputClass} value={form.opensAt} onChange={set("opensAt")} />
        </Field>
        <Field label="Applications close (PHT)" hint="Empty = no closing date.">
          <input type="datetime-local" className={inputClass} value={form.closesAt} onChange={set("closesAt")} />
        </Field>
        <Field label="Membership fee (PHP)" hint="Empty = free. At least 20.00 when charged.">
          <input className={inputClass} inputMode="decimal" placeholder="e.g. 150.00" value={form.fee} onChange={set("fee")} />
        </Field>
        <Field label="Paid memberships end (PHT)" hint="Required with a fee. A later date lets members renew.">
          <input type="datetime-local" className={inputClass} value={form.feeEndsAt} onChange={set("feeEndsAt")} />
        </Field>
      </div>
      {(problem || update.error) && <ErrorBox>{problem ?? actionError(update.error)}</ErrorBox>}
      {saved && !update.isPending && (
        <p className="text-sm text-green-700" role="status">
          Saved.
        </p>
      )}
      <button type="submit" className={primaryButton} disabled={update.isPending}>
        {update.isPending ? "Saving..." : "Save settings"}
      </button>
    </form>
  );
};

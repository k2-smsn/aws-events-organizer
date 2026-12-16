import type { ChangeEvent } from "react";
import type { Visibility } from "../../api/types";
import { Field, inputClass } from "../../components/ui";
import { pricesNeeded, VISIBILITY_OPTIONS, type DetailsForm, type PriceForm, type TierForm } from "../../lib/event-form";

type Input = ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>;

// Title, description, place, times (Philippine time) and refund policy. A published event shows only the description.
export const DetailsFields = ({ form, onChange, onlyDescription = false }: { form: DetailsForm; onChange: (f: DetailsForm) => void; onlyDescription?: boolean }) => {
  const set = (key: keyof DetailsForm) => (e: Input) => onChange({ ...form, [key]: e.target.value });
  const description = (
    <Field label="Description" hint="Up to 2000 characters.">
      <textarea className={inputClass} rows={5} value={form.description} onChange={set("description")} maxLength={2000} />
    </Field>
  );
  if (onlyDescription) return description;
  return (
    <div className="space-y-4">
      <Field label="Title">
        <input className={inputClass} value={form.title} onChange={set("title")} minLength={2} maxLength={120} required />
      </Field>
      {description}
      <Field label="Location">
        <input className={inputClass} value={form.location} onChange={set("location")} minLength={2} maxLength={200} required />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Starts (PHT)">
          <input type="datetime-local" className={inputClass} value={form.startsAt} onChange={set("startsAt")} required />
        </Field>
        <Field label="Ends (PHT)">
          <input type="datetime-local" className={inputClass} value={form.endsAt} onChange={set("endsAt")} required />
        </Field>
        <Field label="Refunds">
          <select className={inputClass} value={form.refundType} onChange={set("refundType")}>
            <option value="none">No refunds</option>
            <option value="until-days-before">Refundable until some days before</option>
          </select>
        </Field>
        {form.refundType === "until-days-before" && (
          <Field label="Days before the event" hint="0 = until the event starts.">
            <input className={inputClass} inputMode="numeric" pattern="[0-9]{1,3}" maxLength={3} required value={form.refundDays} onChange={set("refundDays")} />
          </Field>
        )}
      </div>
    </div>
  );
};

// The prices one tier needs for the visibility, and its optional early bird.
export const PriceFields = <F extends PriceForm>({ form, onChange, visibility }: { form: F; onChange: (f: F) => void; visibility: Visibility }) => {
  const need = pricesNeeded(visibility);
  const set = (key: keyof PriceForm) => (e: Input) => onChange({ ...form, [key]: e.target.value });
  const price = (key: keyof PriceForm, label: string) => (
    <Field label={label}>
      <input className={inputClass} inputMode="decimal" placeholder="0 = free" pattern="\s*[0-9,]{1,9}([.][0-9]{1,2})?\s*" required value={form[key] as string} onChange={set(key)} />
    </Field>
  );
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {need.member && price("member", "Member price (PHP)")}
        {need.nonMember && price("nonMember", need.member ? "Non-member price (PHP)" : "Price (PHP)")}
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={form.earlyBird} onChange={(e) => onChange({ ...form, earlyBird: e.target.checked })} />
        Early bird price
      </label>
      {form.earlyBird && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Early bird ends (PHT)">
            <input type="datetime-local" className={inputClass} value={form.ebUntil} onChange={set("ebUntil")} required />
          </Field>
          {need.member && price("ebMember", "Early member price")}
          {need.nonMember && price("ebNonMember", need.member ? "Early non-member price" : "Early price")}
        </div>
      )}
    </div>
  );
};

// One tier: name, capacity and its prices.
export const TierFields = ({ form, onChange, visibility }: { form: TierForm; onChange: (f: TierForm) => void; visibility: Visibility }) => (
  <div className="space-y-3">
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Tier name">
        <input className={inputClass} value={form.name} onChange={(e) => onChange({ ...form, name: e.target.value })} maxLength={60} required placeholder="e.g. General" />
      </Field>
      <Field label="Capacity" hint="How many tickets this tier can sell.">
        <input className={inputClass} inputMode="numeric" pattern="[0-9]{1,6}" maxLength={6} required value={form.capacity} onChange={(e) => onChange({ ...form, capacity: e.target.value })} />
      </Field>
    </div>
    <PriceFields form={form} onChange={onChange} visibility={visibility} />
  </div>
);

// The visibility select.
export const VisibilitySelect = ({ value, onChange }: { value: Visibility; onChange: (v: Visibility) => void }) => (
  <Field label="Who can buy tickets">
    <select className={inputClass} value={value} onChange={(e) => onChange(e.target.value as Visibility)}>
      {VISIBILITY_OPTIONS.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  </Field>
);

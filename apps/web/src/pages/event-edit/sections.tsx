import { useState, type FormEvent, type ReactNode } from "react";
import { useNavigate } from "react-router";
import { useEventChange } from "../../api/mutations";
import type { EventDetail, Tier, Visibility } from "../../api/types";
import { Badge, dangerButton, ErrorBox, primaryButton, secondaryButton } from "../../components/ui";
import { detailsChanges, detailsFormOf, MAX_TIERS, newTierForm, priceFormOf, tierBody, visibilityBody, type DetailsForm, type PriceForm, type TierForm } from "../../lib/event-form";
import { formatPhp } from "../../lib/money";
import { actionError } from "../../lib/org-page";
import { formatPh } from "../../lib/ph-time";
import { DetailsFields, PriceFields, TierFields, VisibilitySelect } from "./fields";

type Props = { event: EventDetail };

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
    <h2 className="text-lg font-semibold">{title}</h2>
    {children}
  </section>
);

// ---- Details: everything on a draft, only the description once published ----
export const DetailsSection = ({ event }: Props) => {
  const change = useEventChange(event.orgId, event.eventId);
  const [form, setForm] = useState<DetailsForm>(() => detailsFormOf(event));
  const [problem, setProblem] = useState<string | null>(null);
  const published = event.status === "published";

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const changes = detailsChanges(event, form);
    if (!changes.ok) return setProblem(changes.error);
    setProblem(null);
    change.mutate({ method: "PATCH", body: changes.value });
  };

  return (
    <Section title={published ? "Description" : "Details"}>
      <form onSubmit={submit} className="space-y-4">
        {published && <p className="text-sm text-slate-600">A published event can change only its description.</p>}
        <DetailsFields form={form} onChange={setForm} onlyDescription={published} />
        {(problem || change.error) && <ErrorBox>{problem ?? actionError(change.error)}</ErrorBox>}
        <button type="submit" className={primaryButton} disabled={change.isPending}>
          {change.isPending ? "Saving..." : "Save"}
        </button>
      </form>
    </Section>
  );
};

// What a tier costs, for its row: "Members PHP 100.00 / others PHP 150.00, early bird until ...".
const priceSummary = (tier: Tier, visibility: Visibility): string => {
  const p = tier.prices ?? {};
  const money = (c: number | undefined) => (c === undefined ? "?" : c === 0 ? "Free" : formatPhp(c));
  const regular = visibility === "both" ? `Members ${money(p.memberPriceCents)} / others ${money(p.nonMemberPriceCents)}` : money(visibility === "members" ? p.memberPriceCents : p.nonMemberPriceCents);
  return p.earlyBird ? `${regular}, early bird until ${formatPh(p.earlyBird.until)}` : regular;
};

// ---- Tiers of a draft: each one is saved on its own ----
export const TiersSection = ({ event }: Props) => {
  const change = useEventChange(event.orgId, event.eventId);
  const [editing, setEditing] = useState<string | null>(null); // a tierId, "new", or nothing
  const [form, setForm] = useState<TierForm>(() => newTierForm());
  const [problem, setProblem] = useState<string | null>(null);

  const open = (key: string, start: TierForm) => {
    change.reset();
    setProblem(null);
    setForm(start);
    setEditing(key);
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    const body = tierBody(form, event.visibility);
    if (!body.ok) return setProblem(body.error);
    setProblem(null);
    const request = editing === "new" ? { method: "POST" as const, path: "/tiers" } : { method: "PUT" as const, path: `/tiers/${encodeURIComponent(editing ?? "")}` };
    change.mutate({ ...request, body: body.value }, { onSuccess: () => setEditing(null) });
  };
  const remove = (tier: Tier) => {
    if (!window.confirm(`Delete the tier "${tier.name}"?`)) return;
    setEditing(null);
    change.mutate({ method: "DELETE", path: `/tiers/${encodeURIComponent(tier.tierId)}` });
  };

  const editor = (
    <form onSubmit={save} className="space-y-3 rounded-md border border-indigo-200 p-3">
      <TierFields form={form} onChange={setForm} visibility={event.visibility} />
      {problem && <ErrorBox>{problem}</ErrorBox>}
      <div className="flex gap-2">
        <button type="submit" className={primaryButton} disabled={change.isPending}>
          {change.isPending ? "Saving..." : "Save tier"}
        </button>
        <button type="button" className={secondaryButton} onClick={() => setEditing(null)}>
          Cancel
        </button>
      </div>
    </form>
  );

  return (
    <Section title="Tiers">
      {change.error && <ErrorBox>{actionError(change.error)}</ErrorBox>}
      <ul className="space-y-2">
        {event.tiers.map((tier) =>
          editing === tier.tierId ? (
            <li key={tier.tierId}>{editor}</li>
          ) : (
            <li key={tier.tierId} className="flex flex-wrap items-center gap-3 rounded-md border border-slate-200 p-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-slate-900">
                  {tier.name} <span className="font-normal text-slate-500">&middot; capacity {tier.capacity}</span>
                </p>
                <p className="text-slate-600">{priceSummary(tier, event.visibility)}</p>
              </div>
              <button
                type="button"
                className={secondaryButton}
                disabled={change.isPending}
                onClick={() => open(tier.tierId, { name: tier.name, capacity: String(tier.capacity), ...priceFormOf(tier.prices) })}
              >
                Edit
              </button>
              {event.tiers.length > 1 && (
                <button type="button" className={dangerButton} disabled={change.isPending} onClick={() => remove(tier)}>
                  Delete
                </button>
              )}
            </li>
          )
        )}
      </ul>
      {editing === "new"
        ? editor
        : event.tiers.length < MAX_TIERS && (
            <button type="button" className={secondaryButton} disabled={change.isPending} onClick={() => open("new", newTierForm())}>
              Add a tier
            </button>
          )}
    </Section>
  );
};

// ---- Visibility of a draft: a change re-prices every tier in one request ----
export const VisibilitySection = ({ event }: Props) => {
  const change = useEventChange(event.orgId, event.eventId);
  const [open, setOpen] = useState(false);
  const [visibility, setVisibility] = useState<Visibility>(event.visibility);
  const [forms, setForms] = useState<Record<string, PriceForm>>(() => Object.fromEntries(event.tiers.map((t) => [t.tierId, priceFormOf(t.prices)])));
  const [problem, setProblem] = useState<string | null>(null);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = visibilityBody(
      visibility,
      event.tiers.map((t) => ({ tierId: t.tierId, name: t.name, form: forms[t.tierId] }))
    );
    if (!body.ok) return setProblem(body.error);
    setProblem(null);
    change.mutate({ method: "PUT", path: "/visibility", body: body.value });
  };

  return (
    <Section title="Who can buy tickets">
      {!open ? (
        <button type="button" className={secondaryButton} onClick={() => setOpen(true)}>
          Change who can buy
        </button>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <VisibilitySelect value={visibility} onChange={setVisibility} />
          <p className="text-sm text-slate-600">Every tier needs the prices that this choice uses.</p>
          {event.tiers.map((t) => (
            <div key={t.tierId} className="space-y-2 rounded-md border border-slate-200 p-3">
              <p className="text-sm font-medium">{t.name}</p>
              <PriceFields form={forms[t.tierId]} onChange={(f) => setForms((all) => ({ ...all, [t.tierId]: f }))} visibility={visibility} />
            </div>
          ))}
          {(problem || change.error) && <ErrorBox>{problem ?? actionError(change.error)}</ErrorBox>}
          <div className="flex gap-2">
            <button type="submit" className={primaryButton} disabled={change.isPending}>
              {change.isPending ? "Saving..." : "Save"}
            </button>
            <button type="button" className={secondaryButton} onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </Section>
  );
};

// ---- Publish, unpublish, delete; or what happened to a recalled event ----
export const StatusSection = ({ event }: Props) => {
  const change = useEventChange(event.orgId, event.eventId);
  const navigate = useNavigate();
  const orgEvents = `/orgs/${encodeURIComponent(event.orgId)}?tab=events`;

  if (event.status === "recalled") {
    const job = event.recallJob;
    return (
      <Section title="Recalled">
        <p className="text-sm text-slate-700">Reason: {event.recallReason}</p>
        {event.recalledAt && <p className="text-sm text-slate-500">Recalled on {formatPh(event.recalledAt)}</p>}
        <p className="text-sm text-slate-700">
          Tickets: {!job ? "no processing record" : job.status === "pending" ? "being released and refunded..." : job.status === "done" ? "all handled" : "handled, with some errors (check the refunds)"}
        </p>
        {job?.counts && (
          <div className="flex flex-wrap gap-2">
            {Object.entries(job.counts).map(([k, n]) => (
              <Badge key={k}>{`${k}: ${n}`}</Badge>
            ))}
          </div>
        )}
      </Section>
    );
  }

  const setStatus = (status: "published" | "draft") => change.mutate({ method: "PUT", path: "/status", body: { status } });
  return (
    <Section title={event.status === "draft" ? "Publish" : "Published"}>
      {event.status === "draft" ? (
        <>
          <p className="text-sm text-slate-600">
            A draft is visible only to event managers. Once published, students can buy tickets, and tiers, prices and who can buy can no longer change.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={primaryButton}
              disabled={change.isPending}
              onClick={() => window.confirm("Publish this event? Students can then see it and get tickets.") && setStatus("published")}
            >
              Publish
            </button>
            <button
              type="button"
              className={dangerButton}
              disabled={change.isPending}
              onClick={() =>
                window.confirm("Delete this draft for good?") && change.mutate({ method: "DELETE" }, { onSuccess: () => navigate(orgEvents, { replace: true }) })
              }
            >
              Delete draft
            </button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-600">An event can go back to draft only while nobody has a ticket for it. To call it off after that, recall it from the event page.</p>
          <button type="button" className={secondaryButton} disabled={change.isPending} onClick={() => window.confirm("Move this event back to draft?") && setStatus("draft")}>
            Unpublish
          </button>
        </>
      )}
      {change.error && <ErrorBox>{actionError(change.error)}</ErrorBox>}
    </Section>
  );
};

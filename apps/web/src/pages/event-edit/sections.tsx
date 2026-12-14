import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { useEventChange } from "../../api/mutations";
import type { EventDetail, Tier, Visibility } from "../../api/types";
import { AskDialog, Badge, Button, ErrorBox, Section } from "../../components/ui";
import { useUnsavedWarning } from "../../hooks/useUnsavedWarning";
import {
  deleteDraftConfirm,
  deleteTierConfirm,
  detailsChanges,
  detailsFormOf,
  MAX_TIERS,
  newTierForm,
  priceFormOf,
  publishConfirm,
  tierBody,
  unpublishConfirm,
  visibilityBody,
  type DetailsForm,
  type PriceForm,
  type TierForm,
} from "../../lib/event-form";
import { formatPrice, type ConfirmText } from "../../lib/format";
import { actionError } from "../../lib/org-page";
import { formatPh } from "../../lib/ph-time";
import { showToast } from "../../toast";
import { DetailsFields, PriceFields, TierFields, VisibilitySelect } from "./fields";

type Props = { event: EventDetail };

// DETAILS
// Everything on a draft, only the description once published.
export const DetailsSection = ({ event }: Props) => {
  const change = useEventChange(event.orgId, event.eventId);
  const [form, setForm] = useState<DetailsForm>(() => detailsFormOf(event));
  const [problem, setProblem] = useState<string | null>(null);
  const published = event.status === "published";
  useUnsavedWarning(JSON.stringify(form) !== JSON.stringify(detailsFormOf(event)));

  // A save rebuilds this section from the saved event, which drops a mutate() callback, so the toast hangs on the promise.
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const changes = detailsChanges(event, form);
    if (!changes.ok) return setProblem(changes.error);
    setProblem(null);
    change.mutateAsync({ method: "PATCH", body: changes.value }).then(
      () => showToast(published ? "Description saved." : "Event details saved."),
      () => undefined // the error shows in the section
    );
  };

  return (
    <Section title={published ? "Description" : "Details"}>
      <form onSubmit={submit} className="space-y-4">
        {published && <p className="text-sm text-ink-muted">A published event can change only its description.</p>}
        <DetailsFields form={form} onChange={setForm} onlyDescription={published} />
        {(problem || change.error) && <ErrorBox>{problem ?? actionError(change.error)}</ErrorBox>}
        <Button type="submit" busy={change.isPending} busyLabel="Saving...">
          Save
        </Button>
      </form>
    </Section>
  );
};

// What a tier costs, for its row: "Members <price> / others <price>, early bird until <time>".
const priceSummary = (tier: Tier, visibility: Visibility): string => {
  const p = tier.prices ?? {};
  const money = (c: number | undefined) => (c === undefined ? "?" : formatPrice(c));
  const regular = visibility === "both" ? `Members ${money(p.memberPriceCents)} / others ${money(p.nonMemberPriceCents)}` : money(visibility === "members" ? p.memberPriceCents : p.nonMemberPriceCents);
  return p.earlyBird ? `${regular}, early bird until ${formatPh(p.earlyBird.until)}` : regular;
};

// TIERS OF A DRAFT
// Each one is saved on its own.
export const TiersSection = ({ event }: Props) => {
  const change = useEventChange(event.orgId, event.eventId);
  const [editing, setEditing] = useState<string | null>(null); // a tierId, "new", or nothing
  const [form, setForm] = useState<TierForm>(() => newTierForm());
  const [problem, setProblem] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Tier | null>(null);
  const text = deleting ? deleteTierConfirm(deleting.name) : null;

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
  const remove = () => {
    if (!deleting) return;
    setEditing(null);
    change.mutate({ method: "DELETE", path: `/tiers/${encodeURIComponent(deleting.tierId)}` }, { onSettled: () => setDeleting(null) });
  };

  const editor = (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-brand/40 p-3">
      <TierFields form={form} onChange={setForm} visibility={event.visibility} />
      {problem && <ErrorBox>{problem}</ErrorBox>}
      <div className="flex gap-2">
        <Button type="submit" busy={change.isPending} busyLabel="Saving...">
          Save tier
        </Button>
        <Button variant="secondary" onClick={() => setEditing(null)}>
          Cancel
        </Button>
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
            <li key={tier.tierId} className="flex flex-wrap items-center gap-3 rounded-xl border border-line p-3">
              <div className="min-w-0 flex-1 text-sm">
                <p className="font-medium text-ink">
                  {tier.name} <span className="font-normal text-ink-muted">&middot; capacity {tier.capacity}</span>
                </p>
                <p className="text-ink-muted">{priceSummary(tier, event.visibility)}</p>
              </div>
              <Button
                variant="secondary"
                disabled={change.isPending}
                onClick={() => open(tier.tierId, { name: tier.name, capacity: String(tier.capacity), ...priceFormOf(tier.prices) })}
              >
                Edit
              </Button>
              {event.tiers.length > 1 && (
                <Button
                  variant="danger"
                  disabled={change.isPending}
                  onClick={() => {
                    change.reset();
                    setDeleting(tier);
                  }}
                >
                  Delete
                </Button>
              )}
            </li>
          )
        )}
      </ul>
      {editing === "new"
        ? editor
        : event.tiers.length < MAX_TIERS && (
            <Button variant="secondary" disabled={change.isPending} onClick={() => open("new", newTierForm())}>
              Add a tier
            </Button>
          )}
      <AskDialog text={text} busy={change.isPending} onConfirm={remove} onClose={() => setDeleting(null)} />
    </Section>
  );
};

// VISIBILITY OF A DRAFT
// A change prices every tier again in one request.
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
    change.mutateAsync({ method: "PUT", path: "/visibility", body: body.value }).then(
      () => showToast("Who can buy tickets is saved."),
      () => undefined // the error shows in the section
    );
  };

  return (
    <Section title="Who can buy tickets">
      {!open ? (
        <Button variant="secondary" onClick={() => setOpen(true)}>
          Change who can buy
        </Button>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <VisibilitySelect value={visibility} onChange={setVisibility} />
          <p className="text-sm text-ink-muted">Every tier needs the prices that this choice uses.</p>
          {event.tiers.map((t) => (
            <div key={t.tierId} className="space-y-2 rounded-xl border border-line p-3">
              <p className="text-sm font-medium text-ink">{t.name}</p>
              <PriceFields form={forms[t.tierId]} onChange={(f) => setForms((all) => ({ ...all, [t.tierId]: f }))} visibility={visibility} />
            </div>
          ))}
          {(problem || change.error) && <ErrorBox>{problem ?? actionError(change.error)}</ErrorBox>}
          <div className="flex gap-2">
            <Button type="submit" busy={change.isPending} busyLabel="Saving...">
              Save
            </Button>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
          </div>
        </form>
      )}
    </Section>
  );
};

// PUBLISH, UNPUBLISH AND DELETE
// Or what happened to a recalled event.
type StatusAsk = "publish" | "unpublish" | "delete";

export const StatusSection = ({ event }: Props) => {
  const change = useEventChange(event.orgId, event.eventId);
  const navigate = useNavigate();
  const [asking, setAsking] = useState<StatusAsk | null>(null);
  const orgEvents = `/orgs/${encodeURIComponent(event.orgId)}?tab=events`;

  if (event.status === "recalled") {
    const job = event.recallJob;
    return (
      <Section title="Recalled">
        <p className="text-sm text-ink-muted">Reason: {event.recallReason}</p>
        {event.recalledAt && <p className="text-sm text-ink-muted">Recalled on {formatPh(event.recalledAt)}</p>}
        <p className="text-sm text-ink-muted">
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

  const texts: Record<StatusAsk, ConfirmText> = {
    publish: publishConfirm(event.title),
    unpublish: unpublishConfirm(event.title),
    delete: deleteDraftConfirm(event.title),
  };
  const ask = (what: StatusAsk) => {
    change.reset();
    setAsking(what);
  };
  // The dialog stays open (busy) until the server answers. A deleted draft leaves the page.
  const confirm = () => {
    const close = { onSettled: () => setAsking(null) };
    if (asking === "delete") change.mutate({ method: "DELETE" }, { onSuccess: () => navigate(orgEvents, { replace: true }), ...close });
    else if (asking) change.mutate({ method: "PUT", path: "/status", body: { status: asking === "publish" ? "published" : "draft" } }, close);
  };

  return (
    <Section title={event.status === "draft" ? "Publish" : "Published"}>
      {event.status === "draft" ? (
        <>
          <p className="text-sm text-ink-muted">
            A draft is visible only to event managers. Once published, students can buy tickets, and tiers, prices and who can buy can no longer change.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button disabled={change.isPending} onClick={() => ask("publish")}>
              Publish
            </Button>
            <Button variant="danger" disabled={change.isPending} onClick={() => ask("delete")}>
              Delete draft
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-sm text-ink-muted">An event can go back to draft only while nobody has a ticket for it. To call it off after that, recall it from the event page.</p>
          <div>
            <Button variant="secondary" disabled={change.isPending} onClick={() => ask("unpublish")}>
              Unpublish
            </Button>
          </div>
        </>
      )}
      {change.error && <ErrorBox>{actionError(change.error)}</ErrorBox>}
      <AskDialog text={asking ? texts[asking] : null} busy={change.isPending} onConfirm={confirm} onClose={() => setAsking(null)} />
    </Section>
  );
};


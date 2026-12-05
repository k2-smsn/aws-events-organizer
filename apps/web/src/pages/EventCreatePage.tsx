import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useCreateEvent } from "../api/mutations";
import type { Visibility } from "../api/types";
import { ErrorBox, primaryButton, secondaryButton } from "../components/ui";
import { createEventBody, detailsFormOf, MAX_TIERS, newTierForm, type DetailsForm, type TierForm } from "../lib/event-form";
import { actionError } from "../lib/org-page";
import { DetailsFields, TierFields, VisibilitySelect } from "./event-edit/fields";

// /orgs/:orgId/events/new: a new event is saved as a DRAFT (nobody else sees it). Publishing is a step on the editor.
// The API checks events.manage; a person without it gets the API's refusal when saving.
export const EventCreatePage = () => {
  const { orgId = "" } = useParams();
  const navigate = useNavigate();
  const create = useCreateEvent(orgId);
  const [details, setDetails] = useState<DetailsForm>(() => detailsFormOf(null));
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [tiers, setTiers] = useState<TierForm[]>(() => [newTierForm("General")]);
  const [problem, setProblem] = useState<string | null>(null);

  const setTier = (i: number) => (form: TierForm) => setTiers((list) => list.map((t, j) => (j === i ? form : t)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = createEventBody(details, visibility, tiers);
    if (!body.ok) return setProblem(body.error);
    setProblem(null);
    create.mutate(body.value, { onSuccess: (r) => navigate(`/orgs/${encodeURIComponent(orgId)}/events/${encodeURIComponent(r.eventId)}/edit`) });
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      <Link to={`/orgs/${encodeURIComponent(orgId)}?tab=events`} className="text-sm font-medium text-indigo-700 hover:underline">
        &larr; Back to the organization
      </Link>
      <h1 className="text-2xl font-semibold">New event</h1>
      <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-4">
        <DetailsFields form={details} onChange={setDetails} />
        <VisibilitySelect value={visibility} onChange={setVisibility} />
      </section>
      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Tiers</h2>
        {tiers.map((tier, i) => (
          <div key={i} className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
            <TierFields form={tier} onChange={setTier(i)} visibility={visibility} />
            {tiers.length > 1 && (
              <button type="button" className={secondaryButton} onClick={() => setTiers((list) => list.filter((_, j) => j !== i))}>
                Remove this tier
              </button>
            )}
          </div>
        ))}
        {tiers.length < MAX_TIERS && (
          <button type="button" className={secondaryButton} onClick={() => setTiers((list) => [...list, newTierForm()])}>
            Add a tier
          </button>
        )}
      </section>
      {(problem || create.error) && <ErrorBox>{problem ?? actionError(create.error)}</ErrorBox>}
      <button type="submit" className={primaryButton} disabled={create.isPending}>
        {create.isPending ? "Saving..." : "Save as draft"}
      </button>
    </form>
  );
};

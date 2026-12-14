import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { useCreateEvent } from "../api/mutations";
import type { Visibility } from "../api/types";
import { Button, ErrorBox, PageHeader, Section } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { useUnsavedWarning } from "../hooks/useUnsavedWarning";
import { createEventBody, detailsFormOf, MAX_TIERS, newTierForm, type DetailsForm, type TierForm } from "../lib/event-form";
import { actionError } from "../lib/org-page";
import { DetailsFields, TierFields, VisibilitySelect } from "./event-edit/fields";

// /orgs/:orgId/events/new: a new event is saved as a DRAFT that nobody else sees. Publishing happens on the editor.
// The API checks events.manage, so a person without it gets the API's refusal when saving.
export const EventCreatePage = () => {
  const { orgId = "" } = useParams();
  const navigate = useNavigate();
  const create = useCreateEvent(orgId);
  const [details, setDetails] = useState<DetailsForm>(() => detailsFormOf(null));
  const [visibility, setVisibility] = useState<Visibility>("public");
  const [tiers, setTiers] = useState<TierForm[]>(() => [newTierForm("General")]);
  const [problem, setProblem] = useState<string | null>(null);
  // The form as it opened, to tell whether anything was typed since.
  const [blank] = useState(() => JSON.stringify([detailsFormOf(null), "public", [newTierForm("General")]]));
  usePageTitle("New event");
  useUnsavedWarning(!create.isSuccess && JSON.stringify([details, visibility, tiers]) !== blank);

  const setTier = (i: number) => (form: TierForm) => setTiers((list) => list.map((t, j) => (j === i ? form : t)));

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const body = createEventBody(details, visibility, tiers);
    if (!body.ok) return setProblem(body.error);
    setProblem(null);
    create.mutate(body.value, { onSuccess: (r) => navigate(`/orgs/${encodeURIComponent(orgId)}/events/${encodeURIComponent(r.eventId)}/edit`) });
  };

  return (
    <form onSubmit={submit} className="space-y-4">
      <Link to={`/orgs/${encodeURIComponent(orgId)}?tab=events`} className="text-sm font-medium text-brand hover:underline">
        &larr; Back to the organization
      </Link>
      <PageHeader title="New event" subtitle="Saved as a draft: only event managers see it until you publish it." />
      <Section title="Details">
        <div className="space-y-4">
          <DetailsFields form={details} onChange={setDetails} />
          <VisibilitySelect value={visibility} onChange={setVisibility} />
        </div>
      </Section>
      <Section title="Tiers">
        {tiers.map((tier, i) => (
          <div key={i} className="space-y-3 rounded-xl border border-line p-3">
            <TierFields form={tier} onChange={setTier(i)} visibility={visibility} />
            {tiers.length > 1 && (
              <Button variant="secondary" onClick={() => setTiers((list) => list.filter((_, j) => j !== i))}>
                Remove this tier
              </Button>
            )}
          </div>
        ))}
        {tiers.length < MAX_TIERS && (
          <Button variant="secondary" onClick={() => setTiers((list) => [...list, newTierForm()])}>
            Add a tier
          </Button>
        )}
      </Section>
      {(problem || create.error) && <ErrorBox>{problem ?? actionError(create.error)}</ErrorBox>}
      <Button type="submit" busy={create.isPending} busyLabel="Saving...">
        Save as draft
      </Button>
    </form>
  );
};

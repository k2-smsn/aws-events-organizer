import { fromPhInput } from "./ph-time";

// ---- The admin page: new orgs and their Directors ----
// The same limits as the API (services/api create-org.ts); the API still decides (for example that the name is free).

export type NewOrgForm = { name: string; description: string; opensAt: string; closesAt: string };

export const EMPTY_ORG_FORM: NewOrgForm = { name: "", description: "", opensAt: "", closesAt: "" };

type NewOrgBody = { name: string; description: string; applicationsOpenAt?: string; applicationsCloseAt?: string };

// The POST /orgs body: the dates are optional (empty = no date) and typed in Philippine time.
export const newOrgBody = (f: NewOrgForm): { ok: true; value: NewOrgBody } | { ok: false; error: string } => {
  const name = f.name.trim();
  const description = f.description.trim();
  if (name.length < 2 || name.length > 80) return { ok: false, error: "The name must be 2 to 80 characters." };
  if (description.length > 500) return { ok: false, error: "The description must be at most 500 characters." };
  const body: NewOrgBody = { name, description };
  if (f.opensAt) {
    const at = fromPhInput(f.opensAt);
    if (!at) return { ok: false, error: "Enter a complete opening date and time, or leave it empty." };
    body.applicationsOpenAt = at;
  }
  if (f.closesAt) {
    const at = fromPhInput(f.closesAt);
    if (!at) return { ok: false, error: "Enter a complete closing date and time, or leave it empty." };
    body.applicationsCloseAt = at;
  }
  if (body.applicationsOpenAt && body.applicationsCloseAt && body.applicationsCloseAt <= body.applicationsOpenAt) {
    return { ok: false, error: "Applications must close after they open." };
  }
  return { ok: true, value: body };
};

// A light check before asking the API (which looks the email up among the signed-up users).
export const directorEmailError = (email: string): string | null =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? null : "Enter the email address the person signed up with.";

// What the admin sees after PUT /orgs/{orgId}/director.
export const directorResultText = (email: string, changed: boolean): string =>
  changed ? `${email} is now the Director.` : `${email} was already the Director.`;

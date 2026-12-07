import type { ConfirmText } from "./format";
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

// The same light check before Delete user (13d); the API answers 404 for an email nobody signs in with.
export const userEmailError = (email: string): string | null =>
  /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ? null : "Enter the email address the person signs in with.";

// ---- Deactivating an org (Step 12d) ----

// The same limits as the API (set-org-status: 5 to 500 characters, trimmed). The reason is shown to ticket holders.
export const deactivateReasonError = (reason: string): string | null => {
  const r = reason.trim();
  if (r.length < 5) return "Give a reason of at least 5 characters. Ticket holders will see it.";
  if (r.length > 500) return "The reason must be at most 500 characters.";
  return null;
};

export const deactivateConfirm = (name: string): ConfirmText => ({
  title: `Deactivate ${name}?`,
  body: "Its officers can no longer change anything, and every upcoming published event is recalled: ticket holders are told the reason and paid tickets are refunded in full. Recalled events stay recalled even if you reactivate the org.",
  confirmLabel: "Deactivate",
  danger: true,
});

// What the admin sees after a deactivation. Events that kept failing (rare) are recalled by pressing Deactivate again.
export const deactivateResultText = (name: string, r: { recalled: number; failed: number }): string =>
  `${name} is inactive. ${r.recalled === 1 ? "1 upcoming event was" : `${r.recalled} upcoming events were`} recalled.` +
  (r.failed > 0 ? ` ${r.failed} could not be recalled yet: press Deactivate again to finish.` : "");

// What the admin sees after PUT /orgs/{orgId}/director.
export const directorResultText = (email: string, changed: boolean): string =>
  changed ? `${email} is now the Director.` : `${email} was already the Director.`;

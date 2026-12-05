import type { MemberRow, Membership, Org } from "../api/types";
import { errorMessage } from "./format";
import { parsePesos } from "./money";
import { fromPhInput, toPhInput } from "./ph-time";

// ---- The org page: which tabs a viewer gets ----
// Hiding a tab is only for comfort: the API checks the permission on every request.

export type OrgTab = "about" | "events" | "members" | "applications" | "settings" | "roles";

export const TAB_LABELS: Record<OrgTab, string> = {
  about: "About",
  events: "Events",
  members: "Members",
  applications: "Applications",
  settings: "Settings",
  roles: "Roles",
};

type Viewer = Pick<Membership, "status" | "permissions" | "isDirector">;

// Everyone: About and Events. Approved members: the roster. Then one tab per permission; Roles is the Director's alone.
export const orgTabs = (m: Viewer | undefined): OrgTab[] => {
  const tabs: OrgTab[] = ["about", "events"];
  if (m?.status !== "approved") return tabs;
  tabs.push("members");
  if (m.permissions.includes("members.review")) tabs.push("applications");
  if (m.permissions.includes("org.settings.edit")) tabs.push("settings");
  if (m.isDirector) tabs.push("roles");
  return tabs;
};

// The tab named in the address (?tab=), if the viewer has it; otherwise About.
export const tabOf = (requested: string | null, tabs: OrgTab[]): OrgTab =>
  tabs.find((t) => t === requested) ?? "about";

// ---- The Members and Applications tabs ----

// Whether this viewer gets a Remove button on an approved member's row. Same rule as the API (remove-member): a reviewer removes
// a plain member, only the Director removes one who holds a custom role, and the Director is never removed.
export const canRemoveMember = (m: Pick<MemberRow, "roleId" | "status">, viewer: { canReview: boolean; isDirector: boolean }): boolean => {
  if (m.status !== "approved" || m.roleId === "director") return false;
  return m.roleId ? viewer.isDirector : viewer.canReview;
};

export const removeConfirmText = (name: string): string =>
  `Remove ${name} from the org? They lose member access at once. Their fee is not refunded automatically and tickets they already have stay. They can apply again.`;

// The question before refunding a member's last fee. Only an approved member's membership ends with the refund.
export const refundConfirmText = (m: Pick<MemberRow, "name" | "status">): string =>
  `Refund ${m.name}'s last membership fee?${m.status === "approved" ? " Their membership ends when the refund goes through." : ""}`;

// The text shown when an officer action fails. A 403 means the officer's permissions changed since the page loaded (the
// page then reloads them, so the tab or button goes away).
export const actionError = (err: unknown): string => {
  if (err && typeof err === "object" && "status" in err && err.status === 403) return "You no longer have permission for this.";
  return errorMessage(err);
};

// ---- The Settings tab ----

export type SettingsForm = {
  name: string;
  description: string;
  opensAt: string; // datetime-local, Philippine time; empty = no date
  closesAt: string;
  fee: string; // pesos; empty = free
  feeEndsAt: string;
};

type SettingsOrg = Pick<Org, "name" | "description" | "applicationsOpenAt" | "applicationsCloseAt" | "membershipFeeCents" | "membershipExpiresAt">;

export const settingsForm = (org: SettingsOrg): SettingsForm => ({
  name: org.name,
  description: org.description ?? "",
  opensAt: toPhInput(org.applicationsOpenAt),
  closesAt: toPhInput(org.applicationsCloseAt),
  fee: org.membershipFeeCents ? (org.membershipFeeCents / 100).toFixed(2) : "",
  feeEndsAt: toPhInput(org.membershipExpiresAt),
});

// The PATCH /orgs/{orgId} body: ONLY the fields that changed (the API checks the fee and its end date as a pair only when
// one of them is sent, so an unrelated edit still works after a term has ended). Or why the form cannot be sent.
export const settingsChanges = (org: SettingsOrg, form: SettingsForm): { ok: true; body: Record<string, unknown> } | { ok: false; error: string } => {
  const before = settingsForm(org);
  const body: Record<string, unknown> = {};
  const date = (value: string): string | null | undefined => (value === "" ? null : (fromPhInput(value) ?? undefined));

  if (form.name.trim() !== before.name) body.name = form.name.trim();
  if (form.description.trim() !== before.description.trim()) body.description = form.description.trim();
  for (const [field, key] of [
    ["opensAt", "applicationsOpenAt"],
    ["closesAt", "applicationsCloseAt"],
    ["feeEndsAt", "membershipExpiresAt"],
  ] as const) {
    if (form[field] === before[field]) continue;
    const value = date(form[field]);
    if (value === undefined) return { ok: false, error: "Enter a complete date and time." };
    body[key] = value;
  }
  if (form.fee.trim() !== before.fee) {
    const cents = form.fee.trim() === "" ? 0 : parsePesos(form.fee);
    if (cents === null) return { ok: false, error: "Enter the fee in pesos, for example 150.00 (leave it empty for free)." };
    if (cents !== (org.membershipFeeCents ?? 0)) body.membershipFeeCents = cents;
  }
  if (Object.keys(body).length === 0) return { ok: false, error: "Nothing has changed." };
  return { ok: true, body };
};

// ---- The Roles tab ----

// The same limits as the API (title 2 to 40 characters, at least one permission); null = fine to send.
export const roleFormError = (title: string, permissions: string[]): string | null => {
  const t = title.trim();
  if (t.length < 2 || t.length > 40) return "The title must be 2 to 40 characters.";
  if (permissions.length === 0) return "Choose at least one permission.";
  return null;
};

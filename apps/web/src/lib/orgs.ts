import type { Membership, Org } from "../api/types";
import { formatDateTime } from "./format";

// Same rule as the API (services/api application-window.ts); the server decides when you press Apply.
export type ApplyState = "open" | "not-open-yet" | "closed";

export const applyState = (org: Pick<Org, "applicationsOpenAt" | "applicationsCloseAt">, nowIso: string): ApplyState => {
  if (org.applicationsOpenAt && nowIso < org.applicationsOpenAt) return "not-open-yet";
  if (org.applicationsCloseAt && nowIso >= org.applicationsCloseAt) return "closed";
  return "open";
};

export const windowText = (org: Pick<Org, "applicationsOpenAt" | "applicationsCloseAt">, state: ApplyState): string | null => {
  if (state === "closed") return "Applications are closed";
  if (state === "not-open-yet" && org.applicationsOpenAt) return `Applications open ${formatDateTime(org.applicationsOpenAt)}`;
  if (state === "open" && org.applicationsCloseAt) return `Applications close ${formatDateTime(org.applicationsCloseAt)}`;
  return null; // no window: always open
};

export const membershipFor = (memberships: Membership[], orgId: string): Membership | undefined =>
  memberships.find((m) => m.orgId === orgId);

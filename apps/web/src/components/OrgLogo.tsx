import type { Org } from "../api/types";

// The org's logo, or its first letter on a coloured square.
export const OrgLogo = ({ org, size = "h-12 w-12" }: { org: Pick<Org, "name" | "logoUrl">; size?: string }) =>
  org.logoUrl ? (
    <img src={org.logoUrl} alt="" className={`${size} shrink-0 rounded-xl object-cover shadow-card ring-1 ring-line/80`} />
  ) : (
    <span className={`${size} flex shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-brand-soft to-subtle text-lg font-semibold text-brand-ink shadow-card ring-1 ring-brand/15`} aria-hidden="true">
      {org.name.slice(0, 1).toUpperCase()}
    </span>
  );

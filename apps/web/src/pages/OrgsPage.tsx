import { useLocation } from "react-router";
import { useApply, useStartMembershipCheckout } from "../api/mutations";
import { useMyMemberships, useOrgs } from "../api/queries";
import type { Membership, Org } from "../api/types";
import { Badge, ErrorBox, primaryButton, Spinner } from "../components/ui";
import { errorMessage } from "../lib/format";
import { applyState, feeDue, feeText, membershipFeeNote, membershipFor, membershipReturnNotice, payFeeLabel, windowText } from "../lib/orgs";
import { checkoutReturn } from "../lib/tickets";

type CardProps = {
  org: Org;
  membership: Membership | undefined;
  nowIso: string;
  onApply: () => void;
  applying: boolean;
  onPay: () => void;
  paying: boolean;
  error: unknown;
};

const OrgCard = ({ org, membership, nowIso, onApply, applying, onPay, paying, error }: CardProps) => {
  const state = applyState(org, nowIso);
  const note = windowText(org, state);
  const canApply = state === "open" && (!membership || membership.status === "rejected");
  const fee = feeText(org);
  const payLabel = membership ? payFeeLabel(membership, paying) : null;
  const feeNote = membership ? membershipFeeNote(membership) : null;

  return (
    <li className="space-y-2 rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="text-lg font-semibold">{org.name}</h2>
        {membership?.status === "approved" && !feeDue(membership) && <Badge tone="green">{membership.roleTitle ? `Member \u00B7 ${membership.roleTitle}` : "Member"}</Badge>}
        {membership && feeDue(membership) && <Badge tone="amber">Membership fee due</Badge>}
        {membership?.status === "pending" && <Badge tone="amber">Application pending</Badge>}
        {membership?.status === "rejected" && <Badge tone="red">Application declined</Badge>}
      </div>
      {org.description && <p className="whitespace-pre-line text-sm text-slate-700">{org.description}</p>}
      {fee && <p className="text-sm text-slate-600">{fee}</p>}
      {note && <p className="text-sm text-slate-500">{note}</p>}
      {feeNote && <p className="text-sm text-slate-600">{feeNote}</p>}
      {error !== null && error !== undefined && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {canApply && (
        <button type="button" className={primaryButton} disabled={applying} onClick={onApply}>
          {applying ? "Applying..." : membership?.status === "rejected" ? "Apply again" : "Apply to join"}
        </button>
      )}
      {payLabel && (
        <button type="button" className={primaryButton} disabled={paying} onClick={onPay}>
          {payLabel}
        </button>
      )}
    </li>
  );
};

// All organizations, with the caller's membership status, an Apply button while applications are open, and the membership fee
// (a Pay button once an application is approved). PayMongo sends the student back here with ?checkout=success or cancelled.
export const OrgsPage = () => {
  const returned = checkoutReturn(useLocation().search);
  const orgs = useOrgs();
  const memberships = useMyMemberships(returned === "success");
  const apply = useApply();
  const pay = useStartMembershipCheckout();

  if (orgs.isPending || memberships.isPending) return <Spinner />;
  if (orgs.error || memberships.error) return <ErrorBox>{errorMessage(orgs.error ?? memberships.error)}</ErrorBox>;

  const nowIso = new Date().toISOString();
  const list = orgs.data.orgs;
  const notice = membershipReturnNotice(returned, memberships.data.memberships);

  // The server makes (or finds) the PayMongo page; the browser then leaves for it. A success return brings the student back here.
  const handlePay = (orgId: string) => {
    apply.reset();
    pay.mutate(orgId, { onSuccess: (result) => window.location.assign(result.checkoutUrl) });
  };

  return (
    <div>
      <h1 className="mb-4 text-2xl font-semibold">Organizations</h1>
      {notice && (
        <div className={`mb-4 rounded-lg border p-4 text-sm ${notice.tone === "green" ? "border-green-300 bg-green-50" : "border-amber-300 bg-amber-50"}`} role="status">
          {notice.text}
        </div>
      )}
      {list.length === 0 && <p className="py-10 text-center text-sm text-slate-500">No organizations yet.</p>}
      <ul className="space-y-3">
        {list.map((org) => (
          <OrgCard
            key={org.orgId}
            org={org}
            membership={membershipFor(memberships.data.memberships, org.orgId)}
            nowIso={nowIso}
            onApply={() => {
              pay.reset();
              apply.mutate(org.orgId);
            }}
            applying={apply.isPending && apply.variables === org.orgId}
            onPay={() => handlePay(org.orgId)}
            paying={pay.isPending && pay.variables === org.orgId}
            error={apply.variables === org.orgId ? apply.error : pay.variables === org.orgId ? pay.error : null}
          />
        ))}
      </ul>
    </div>
  );
};

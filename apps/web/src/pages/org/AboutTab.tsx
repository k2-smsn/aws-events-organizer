import { useApply, useRenewMembership, useStartMembershipCheckout } from "../../api/mutations";
import type { Membership, Org } from "../../api/types";
import { ErrorBox, primaryButton } from "../../components/ui";
import { errorMessage } from "../../lib/format";
import { applyState, feeText, membershipFeeNote, payFeeLabel, renewLabel, windowText } from "../../lib/orgs";

// What the org is, its application window and fee, and the Apply, Pay or Renew button.
export const AboutTab = ({ org, membership }: { org: Org; membership: Membership | undefined }) => {
  const apply = useApply();
  const pay = useStartMembershipCheckout();
  const renew = useRenewMembership();
  const state = applyState(org, new Date().toISOString());
  const note = windowText(org, state);
  const canApply = state === "open" && (!membership || membership.status === "rejected");
  const fee = feeText(org);
  const payLabel = membership ? payFeeLabel(membership, pay.isPending) : null;
  const renewText = membership ? renewLabel(membership, renew.isPending) : null;
  const feeNote = membership ? membershipFeeNote(membership) : null;
  const error = apply.error ?? pay.error ?? renew.error;

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4">
      {org.description ? <p className="whitespace-pre-line text-sm text-slate-700">{org.description}</p> : <p className="text-sm text-slate-500">No description yet.</p>}
      {fee && <p className="text-sm text-slate-600">{fee}</p>}
      {note && <p className="text-sm text-slate-500">{note}</p>}
      {feeNote && <p className="text-sm text-slate-600">{feeNote}</p>}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {canApply && (
        <button
          type="button"
          className={primaryButton}
          disabled={apply.isPending}
          onClick={() => {
            pay.reset();
            renew.reset();
            apply.mutate(org.orgId);
          }}
        >
          {apply.isPending ? "Applying..." : membership?.status === "rejected" ? "Apply again" : "Apply to join"}
        </button>
      )}
      {payLabel && (
        <button
          type="button"
          className={primaryButton}
          disabled={pay.isPending}
          // The server makes (or finds) the PayMongo page; the browser leaves for it and comes back to /orgs.
          onClick={() => {
            apply.reset();
            renew.reset();
            pay.mutate(org.orgId, { onSuccess: (result) => window.location.assign(result.checkoutUrl) });
          }}
        >
          {payLabel}
        </button>
      )}
      {renewText && (
        <button
          type="button"
          className={primaryButton}
          disabled={renew.isPending}
          onClick={() => {
            apply.reset();
            pay.reset();
            renew.mutate(org.orgId);
          }}
        >
          {renewText}
        </button>
      )}
    </div>
  );
};

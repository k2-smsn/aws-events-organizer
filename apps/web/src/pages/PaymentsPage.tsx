import { Link } from "react-router";
import { useRefundMyFee } from "../api/mutations";
import { useMyPayments } from "../api/queries";
import type { PaymentRow } from "../api/types";
import { Badge, ErrorBox, secondaryButton, Spinner } from "../components/ui";
import { errorMessage, formatDateTime, formatPrice } from "../lib/format";
import { feeRefundConfirmText, paymentStatusLabel, paymentStatusTone, paymentTitle } from "../lib/payments";

const Row = ({ row, onRefund, busy }: { row: PaymentRow; onRefund: () => void; busy: boolean }) => (
  <li className="space-y-1 rounded-lg border border-slate-200 bg-white p-4">
    <div className="flex flex-wrap items-center gap-2">
      <Badge tone={paymentStatusTone(row.status)}>{paymentStatusLabel(row.status)}</Badge>
      <span className="text-sm font-semibold">{formatPrice(row.amountCents)}</span>
    </div>
    {row.kind === "ticket" && row.eventId ? (
      <Link to={`/events/${row.eventId}`} className="block font-medium hover:text-indigo-700">
        {paymentTitle(row)}
      </Link>
    ) : row.orgId ? (
      <Link to={`/orgs/${row.orgId}`} className="block font-medium hover:text-indigo-700">
        {paymentTitle(row)}
      </Link>
    ) : (
      <p className="font-medium">{paymentTitle(row)}</p>
    )}
    <p className="text-sm text-slate-600">
      Paid {formatDateTime(row.paidAt)}
      {row.refundedAt ? ` · refunded ${formatDateTime(row.refundedAt)}` : ""}
    </p>
    {row.canRefund && row.refundableUntil && (
      <div className="flex flex-wrap items-center gap-3 pt-1">
        <button type="button" className={secondaryButton} disabled={busy} onClick={onRefund}>
          Refund fee
        </button>
        <span className="text-xs text-slate-500">Refundable until {formatDateTime(row.refundableUntil)}</span>
      </div>
    )}
    {row.kind === "ticket" && row.status === "paid" && <p className="text-xs text-slate-500">To cancel this ticket, open it from My tickets.</p>}
  </li>
);

// The caller's payments (12e), newest first: tickets and membership fees whose money arrived, with their state. A membership
// fee inside its 28-day window can be refunded here.
export const PaymentsPage = () => {
  const { data, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useMyPayments();
  const refund = useRefundMyFee();
  const rows = data?.pages.flatMap((page) => page.payments) ?? [];

  const handleRefund = (row: PaymentRow) => {
    if (!row.orgId || !window.confirm(feeRefundConfirmText(row))) return;
    refund.mutate(row.orgId);
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Payments</h1>
        <button type="button" className={secondaryButton} disabled={isFetching} onClick={() => void refetch()}>
          {isFetching ? "Refreshing..." : "Refresh"}
        </button>
      </div>

      {refund.error && (
        <div className="mb-4">
          <ErrorBox>{errorMessage(refund.error)}</ErrorBox>
        </div>
      )}
      {isPending && <Spinner />}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {data && rows.length === 0 && !hasNextPage && (
        <p className="py-10 text-center text-sm text-slate-500">No payments yet. A payment you just made can take a moment to appear: press Refresh.</p>
      )}
      {rows.length > 0 && (
        <ul className="space-y-3">
          {rows.map((row) => (
            <Row key={row.paymentId} row={row} onRefund={() => handleRefund(row)} busy={refund.isPending} />
          ))}
        </ul>
      )}
      {hasNextPage && (
        <div className="mt-6 text-center">
          <button type="button" className={secondaryButton} disabled={isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {isFetchingNextPage ? "Loading..." : "Load more"}
          </button>
        </div>
      )}
    </div>
  );
};

import { Receipt, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import { useRefundMyFee } from "../api/mutations";
import { useMyPayments } from "../api/queries";
import type { PaymentRow } from "../api/types";
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBox, LoadMore, PageHeader, Skeleton } from "../components/ui";
import { usePageTitle } from "../hooks/usePageTitle";
import { errorMessage, formatDateTime, formatPrice } from "../lib/format";
import { feeRefundConfirmText, paymentStatusLabel, paymentStatusTone, paymentTitle } from "../lib/payments";

const Row = ({ row, onRefund, busy }: { row: PaymentRow; onRefund: () => void; busy: boolean }) => (
  <li>
    <Card className="space-y-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Badge tone={paymentStatusTone(row.status)}>{paymentStatusLabel(row.status)}</Badge>
        <span className="text-base font-semibold tabular-nums text-ink">{formatPrice(row.amountCents)}</span>
      </div>
      {row.kind === "ticket" && row.eventId ? (
        <Link to={`/events/${row.eventId}`} className="block font-medium text-ink hover:text-brand">
          {paymentTitle(row)}
        </Link>
      ) : row.orgId ? (
        <Link to={`/orgs/${row.orgId}`} className="block font-medium text-ink hover:text-brand">
          {paymentTitle(row)}
        </Link>
      ) : (
        <p className="font-medium text-ink">{paymentTitle(row)}</p>
      )}
      <p className="text-sm text-ink-muted">
        Paid {formatDateTime(row.paidAt)}
        {row.refundedAt ? ` · refunded ${formatDateTime(row.refundedAt)}` : ""}
      </p>
      {row.canRefund && row.refundableUntil && (
        <div className="flex flex-wrap items-center gap-3 pt-2">
          <Button variant="secondary" disabled={busy} onClick={onRefund}>
            Refund fee
          </Button>
          <span className="text-xs text-ink-muted">Refundable until {formatDateTime(row.refundableUntil)}</span>
        </div>
      )}
      {row.kind === "ticket" && row.status === "paid" && <p className="text-xs text-ink-muted">To cancel this ticket, open it from My tickets.</p>}
    </Card>
  </li>
);

// The caller's payments, newest first: tickets and membership fees whose money arrived, with their state. A membership fee
// inside its 28 day window can be refunded here.
export const PaymentsPage = () => {
  usePageTitle("Payments");
  const { data, error, isPending, isFetching, isFetchingNextPage, hasNextPage, fetchNextPage, refetch } = useMyPayments();
  const refund = useRefundMyFee();
  const rows = data?.pages.flatMap((page) => page.payments) ?? [];
  // The fee the refund dialog is asking about, or null when it is closed.
  const [asking, setAsking] = useState<PaymentRow | null>(null);

  const handleRefund = () => {
    if (!asking?.orgId) return;
    refund.mutate(asking.orgId, { onSettled: () => setAsking(null) });
  };

  return (
    <div>
      <PageHeader
        title="Payments"
        subtitle="Tickets and membership fees you paid, newest first."
        actions={
          <Button variant="secondary" busy={isFetching && !isPending} busyLabel="Refreshing..." onClick={() => void refetch()}>
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {refund.error && (
        <div className="mb-4">
          <ErrorBox>{errorMessage(refund.error)}</ErrorBox>
        </div>
      )}
      {isPending && (
        <Card>
          <Skeleton lines={3} label="Loading payments..." />
        </Card>
      )}
      {error && <ErrorBox>{errorMessage(error)}</ErrorBox>}
      {data && rows.length === 0 && !hasNextPage && (
        <Card>
          <EmptyState icon={<Receipt className="h-6 w-6" aria-hidden="true" />} title="No payments yet">
            A payment you just made can take a moment to appear: press Refresh.
          </EmptyState>
        </Card>
      )}
      {rows.length > 0 && (
        <ul className="space-y-3">
          {rows.map((row) => (
            <Row key={row.paymentId} row={row} onRefund={() => setAsking(row)} busy={refund.isPending} />
          ))}
        </ul>
      )}
      <LoadMore hasNextPage={hasNextPage} loading={isFetchingNextPage} onLoad={() => void fetchNextPage()} />

      <ConfirmDialog
        open={asking !== null}
        title="Refund your membership fee?"
        confirmLabel="Refund fee"
        danger
        busy={refund.isPending}
        onConfirm={handleRefund}
        onClose={() => setAsking(null)}
      >
        {asking && feeRefundConfirmText(asking)}
      </ConfirmDialog>
    </div>
  );
};

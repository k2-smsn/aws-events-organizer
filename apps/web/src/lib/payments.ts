import type { PaymentRow, PaymentRowStatus } from "../api/types";

// The payment history page (12e): what each row says and the question before a fee refund. Pure rules, tested in
// tests/payments.test.ts.

export const paymentStatusLabel = (status: PaymentRowStatus): string =>
  status === "paid" ? "Paid" : status === "refunded" ? "Refunded" : "Refund on its way";

export const paymentStatusTone = (status: PaymentRowStatus): "success" | "warning" | "neutral" =>
  status === "paid" ? "success" : status === "refund_pending" ? "warning" : "neutral";

// What the row is for: "Ticket: Gala" or "Membership fee: Chess Club" (a name that could not be read is left out).
export const paymentTitle = (row: Pick<PaymentRow, "kind" | "title">): string => {
  const what = row.kind === "membership" ? "Membership fee" : "Ticket";
  return row.title ? `${what}: ${row.title}` : what;
};

// Money in a message reads "PHP 250.00".
export const formatPhp = (cents: number): string => `PHP ${(cents / 100).toFixed(2)}`;

// The question before a member takes their fee back.
export const feeRefundConfirmText = (row: Pick<PaymentRow, "amountCents" | "title">): string =>
  `Refund your membership fee of ${formatPhp(row.amountCents)}${row.title ? ` for ${row.title}` : ""}? Your membership ends at once (member prices stop), and the money goes back to the payment method you used. It can take a few days to arrive.`;

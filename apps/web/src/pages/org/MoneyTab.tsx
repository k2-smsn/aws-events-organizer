import { Wallet } from "lucide-react";
import { useOrgMoney } from "../../api/queries";
import type { MoneyLine } from "../../api/types";
import { Card, EmptyState, ErrorBox, LoadMore, Skeleton } from "../../components/ui";
import { errorMessage, formatPhp } from "../../lib/format";
import { amountText, causeText, purposeText } from "../../lib/org-money";
import { formatPh } from "../../lib/ph-time";

// What the org earned and gave back (officers only): three totals, then one line per payment or refund, newest first.
export const MoneyTab = ({ orgId }: { orgId: string }) => {
  const { data, error, isPending, isFetchingNextPage, hasNextPage, fetchNextPage } = useOrgMoney(orgId);

  if (isPending) return <Skeleton lines={5} />;
  if (error) return <ErrorBox>{errorMessage(error)}</ErrorBox>;
  const totals = data.pages[0].totals;
  const lines = data.pages.flatMap((page) => page.lines);

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-2 sm:gap-3">
        <Total label="Came in" cents={totals.inCents} />
        <Total label="Refunded" cents={totals.outCents} />
        <Total label="Kept" cents={totals.netCents} strong />
      </div>
      <p className="text-sm text-ink-muted">All money goes through the platform&apos;s PayMongo account. Amounts are what students paid, before PayMongo&apos;s fee.</p>
      {lines.length === 0 ? (
        <Card>
          <EmptyState icon={<Wallet className="h-6 w-6" />} title="No money yet">
            Ticket sales, membership fees and refunds show here once a student pays.
          </EmptyState>
        </Card>
      ) : (
        <Card flush>
          <ul className="divide-y divide-line">
            {lines.map((line) => (
              <Line key={line.id} line={line} />
            ))}
          </ul>
        </Card>
      )}
      <LoadMore hasNextPage={hasNextPage} loading={isFetchingNextPage} onLoad={() => void fetchNextPage()} />
    </div>
  );
};

const Total = ({ label, cents, strong = false }: { label: string; cents: number; strong?: boolean }) => (
  <div className="rounded-2xl border border-line/80 bg-surface p-3 tabular-nums shadow-card sm:p-5">
    <p className="text-xs text-ink-muted sm:text-sm">{label}</p>
    <p className={`mt-1 break-words text-sm font-semibold tabular-nums sm:text-xl ${strong ? "text-brand-ink" : "text-ink"}`}>{formatPhp(cents)}</p>
  </div>
);

const Line = ({ line }: { line: MoneyLine }) => {
  const cause = causeText(line);
  return (
    <li className="flex items-start gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink">{purposeText(line)}</p>
        <p className="text-sm text-ink-muted">{line.userName ?? "A student"}</p>
        {cause && <p className="text-sm text-ink-muted">{cause}</p>}
        <p className="text-xs text-ink-muted">{formatPh(line.at)}</p>
      </div>
      <p className={`whitespace-nowrap text-sm font-semibold tabular-nums ${line.flow === "out" ? "text-danger" : "text-success"}`}>{amountText(line)}</p>
    </li>
  );
};

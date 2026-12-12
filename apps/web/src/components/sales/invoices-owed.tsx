import { useTranslation } from "react-i18next";
import type { InvoicesOwed } from "@/fetchers/sales/invoices";
import { useInvoicesOwed } from "@/hooks/queries/sales/use-invoices";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { SalesMoney } from "./money";

type Owed = InvoicesOwed["currencies"][number];

/**
 * What customers owe, per currency: sent and not paid, and how much of that
 * is overdue. Of one customer, or of everyone. Nothing when nothing is owed.
 */
export function InvoicesOwedStrip({
  workspaceId,
  customerId,
  onOpen,
  className,
}: {
  workspaceId: string;
  customerId?: string;
  /** Shows the invoices behind a figure. */
  onOpen?: (status: "sent" | "overdue") => void;
  className?: string;
}) {
  const { t } = useTranslation();
  const { canReadSalesInvoices } = useWorkspacePermission();
  const owed = useInvoicesOwed(workspaceId, customerId, canReadSalesInvoices());
  const currencies = owed.data?.currencies ?? [];
  if (currencies.length === 0) return null;
  return (
    <section
      aria-label={t("sales:invoices.owed.title")}
      className={cn("flex flex-wrap gap-2", className)}
    >
      {currencies.map((entry) => (
        <div key={entry.currency} className="contents">
          <Figure
            label={t("sales:invoices.owed.open", { count: entry.openCount })}
            value={entry.open}
            entry={entry}
            onOpen={onOpen && (() => onOpen("sent"))}
          />
          {entry.overdueCount > 0 && (
            <Figure
              late
              label={t("sales:invoices.owed.overdue", {
                count: entry.overdueCount,
              })}
              value={entry.overdue}
              entry={entry}
              onOpen={onOpen && (() => onOpen("overdue"))}
            />
          )}
        </div>
      ))}
    </section>
  );
}

function Figure({
  label,
  value,
  entry,
  late = false,
  onOpen,
}: {
  label: string;
  value: string | null;
  entry: Owed;
  late?: boolean;
  onOpen?: () => void;
}) {
  const body = (
    <>
      <span className="text-muted-foreground text-xs">{label}</span>
      <SalesMoney
        value={value}
        currency={entry.currency}
        className={cn(
          "font-semibold text-sm",
          late && value !== null && "text-destructive-foreground",
        )}
      />
    </>
  );
  const frame =
    "flex min-w-36 flex-1 flex-col items-start gap-0.5 rounded-md border border-border bg-card px-3 py-2 text-start sm:max-w-56";
  return onOpen ? (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        frame,
        "outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring",
      )}
    >
      {body}
    </button>
  ) : (
    <div className={frame}>{body}</div>
  );
}

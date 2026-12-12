import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";

// The statuses of quotes, orders and invoices. Every Sales screen, the
// customer page and the public pages show them with these.

export type SalesOrderStatus =
  | "draft"
  | "in_approval"
  | "open"
  | "partly_shipped"
  | "shipped"
  | "closed"
  | "cancelled";
export type SalesQuoteStatus =
  | "draft"
  | "sent"
  | "accepted"
  | "partly_accepted"
  | "lost"
  | "expired"
  | "cancelled"
  | "replaced";
export type SalesInvoiceStatus = "draft" | "sent" | "paid" | "voided";

const GREY = "bg-(--status-backlog)";
const WAITING = "bg-(--status-unstarted)";
const MOVING = "bg-(--status-started)";
const DONE = "bg-(--status-completed)";
const OFF = "bg-(--status-cancelled)";

const ORDER_DOT: Record<SalesOrderStatus, string> = {
  draft: GREY,
  in_approval: "bg-warning",
  open: WAITING,
  partly_shipped: MOVING,
  shipped: DONE,
  closed: DONE,
  cancelled: OFF,
};
const QUOTE_DOT: Record<SalesQuoteStatus, string> = {
  draft: GREY,
  sent: MOVING,
  accepted: DONE,
  partly_accepted: DONE,
  lost: OFF,
  expired: "bg-warning",
  cancelled: OFF,
  replaced: OFF,
};
const INVOICE_DOT: Record<SalesInvoiceStatus, string> = {
  draft: GREY,
  sent: MOVING,
  paid: DONE,
  voided: OFF,
};

export function useSalesOrderStatusLabels(): Record<SalesOrderStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("sales:orders.status.draft"),
    in_approval: t("sales:orders.status.in_approval"),
    open: t("sales:orders.status.open"),
    partly_shipped: t("sales:orders.status.partly_shipped"),
    shipped: t("sales:orders.status.shipped"),
    closed: t("sales:orders.status.closed"),
    cancelled: t("sales:orders.status.cancelled"),
  };
}

export function useQuoteStatusLabels(): Record<SalesQuoteStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("sales:orders.quoteStatus.draft"),
    sent: t("sales:orders.quoteStatus.sent"),
    accepted: t("sales:orders.quoteStatus.accepted"),
    partly_accepted: t("sales:orders.quoteStatus.partly_accepted"),
    lost: t("sales:orders.quoteStatus.lost"),
    expired: t("sales:orders.quoteStatus.expired"),
    cancelled: t("sales:orders.quoteStatus.cancelled"),
    replaced: t("sales:orders.quoteStatus.replaced"),
  };
}

export function useInvoiceStatusLabels(): Record<SalesInvoiceStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("sales:orders.invoiceStatus.draft"),
    sent: t("sales:orders.invoiceStatus.sent"),
    paid: t("sales:orders.invoiceStatus.paid"),
    voided: t("sales:orders.invoiceStatus.voided"),
  };
}

function StatusBadge({
  dot,
  label,
  className,
}: {
  dot: string;
  label: string;
  className?: string;
}) {
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", className)}>
      <span aria-hidden className={cn("size-1.5 rounded-full", dot)} />
      {label}
    </Badge>
  );
}

export function SalesOrderStatusBadge({
  status,
  className,
}: {
  status: SalesOrderStatus;
  className?: string;
}) {
  return (
    <StatusBadge
      dot={ORDER_DOT[status]}
      label={useSalesOrderStatusLabels()[status]}
      className={className}
    />
  );
}

export function QuoteStatusBadge({
  status,
  className,
}: {
  status: SalesQuoteStatus;
  className?: string;
}) {
  return (
    <StatusBadge
      dot={QUOTE_DOT[status]}
      label={useQuoteStatusLabels()[status]}
      className={className}
    />
  );
}

export function InvoiceStatusBadge({
  status,
  className,
}: {
  status: SalesInvoiceStatus;
  className?: string;
}) {
  return (
    <StatusBadge
      dot={INVOICE_DOT[status]}
      label={useInvoiceStatusLabels()[status]}
      className={className}
    />
  );
}

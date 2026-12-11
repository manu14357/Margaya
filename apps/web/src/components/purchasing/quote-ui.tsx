import { Link } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { TopBarBack } from "@/components/common/header/top-bar-back";
import { errorText } from "@/components/maintenance/maintenance-common";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { QuoteStatus, RfqStatus } from "@/fetchers/purchasing/rfqs";
import { cn } from "@/lib/cn";
import {
  type PostingProblem,
  readPreflight,
  readStatusConflict,
} from "@/lib/posting/preflight";
import { formatCalendarDate } from "@/lib/recurrence";

// Shared by the quote screens: statuses, links, dates and errors.

export const RFQ_RECORD = "rfq";
export const QUOTE_RECORD = "supplier_quote";

export const RFQ_STATUSES: readonly RfqStatus[] = [
  "draft",
  "sent",
  "closed",
  "cancelled",
];
export const QUOTE_STATUSES: readonly QuoteStatus[] = [
  "draft",
  "requested",
  "submitted",
  "declined",
  "active",
  "ordered",
  "cancelled",
];

const RFQ_DOT: Record<RfqStatus, string> = {
  draft: "bg-(--status-backlog)",
  sent: "bg-(--status-started)",
  closed: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};
const QUOTE_DOT: Record<QuoteStatus, string> = {
  draft: "bg-(--status-backlog)",
  requested: "bg-(--status-unstarted)",
  submitted: "bg-(--status-started)",
  declined: "bg-(--status-cancelled)",
  active: "bg-(--status-completed)",
  ordered: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

export function useRfqStatusLabels(): Record<RfqStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("purchasing:quotes.rfqStatus.draft"),
    sent: t("purchasing:quotes.rfqStatus.sent"),
    closed: t("purchasing:quotes.rfqStatus.closed"),
    cancelled: t("purchasing:quotes.rfqStatus.cancelled"),
  };
}

export function useQuoteStatusLabels(): Record<QuoteStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("purchasing:quotes.quoteStatus.draft"),
    requested: t("purchasing:quotes.quoteStatus.requested"),
    submitted: t("purchasing:quotes.quoteStatus.submitted"),
    declined: t("purchasing:quotes.quoteStatus.declined"),
    active: t("purchasing:quotes.quoteStatus.active"),
    ordered: t("purchasing:quotes.quoteStatus.ordered"),
    cancelled: t("purchasing:quotes.quoteStatus.cancelled"),
  };
}

function StatusChip({ dot, label }: { dot: string; label: string }) {
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span aria-hidden className={cn("size-1.5 rounded-full", dot)} />
      {label}
    </Badge>
  );
}

export function RfqStatusBadge({ status }: { status: RfqStatus }) {
  const labels = useRfqStatusLabels();
  return <StatusChip dot={RFQ_DOT[status]} label={labels[status]} />;
}

export function QuoteStatusBadge({ status }: { status: QuoteStatus }) {
  const labels = useQuoteStatusLabels();
  return <StatusChip dot={QUOTE_DOT[status]} label={labels[status]} />;
}

/** "Dec 20, 2026" for a calendar day, in the reader's language. */
export function useDay() {
  const { i18n } = useTranslation();
  return (value: string) => formatCalendarDate(value, i18n.language);
}

/** A stored decimal for a field: "100.500000" reads "100.5", null is "". */
export const trimZeros = (value: string | null) =>
  value?.includes(".") ? value.replace(/\.?0+$/, "") : (value ?? "");

type LinkElement = ReactElement<{ className?: string; children?: ReactNode }>;

export const rfqLink = (
  workspaceId: string,
  rfqId: string,
  children?: ReactNode,
): LinkElement => (
  <Link
    to="/dashboard/workspace/$workspaceId/purchasing/rfqs/$rfqId"
    params={{ workspaceId, rfqId }}
  >
    {children}
  </Link>
);

export const quoteLink = (
  workspaceId: string,
  quoteId: string,
  children?: ReactNode,
): LinkElement => (
  <Link
    to="/dashboard/workspace/$workspaceId/purchasing/quotes/$quoteId"
    params={{ workspaceId, quoteId }}
  >
    {children}
  </Link>
);

export const orderLink = (
  workspaceId: string,
  orderId: string,
  children?: ReactNode,
): LinkElement => (
  <Link
    to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
    params={{ workspaceId, orderId }}
  >
    {children}
  </Link>
);

/** Back to the list a request or a quote was opened from. */
export function QuotesBack({
  workspaceId,
  kind,
}: {
  workspaceId: string;
  kind: "requests" | "quotes";
}) {
  const { t } = useTranslation();
  return (
    <TopBarBack
      label={t("purchasing:quotes.back")}
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/purchasing"
          params={{ workspaceId }}
          search={{ tab: "quotes", ...(kind === "quotes" ? { kind } : {}) }}
        />
      }
    />
  );
}

/** The sentence for a problem an order from quotes can answer with. */
export function useQuoteProblem() {
  const { t } = useTranslation();
  const day = useDay();
  return (problem: PostingProblem): string => {
    const values = problem.values ?? {};
    switch (problem.code) {
      case "lines_without_price":
        return t("purchasing:quotes.problems.lines_without_price", {
          count: Number(values.count ?? 0),
        });
      case "no_price_chosen":
        return t("purchasing:quotes.problems.no_price_chosen");
      case "quote_expired":
        return t("purchasing:quotes.problems.quote_expired", {
          quote: String(values.quote ?? ""),
          date: day(String(values.date ?? "")),
        });
      default:
        return problem.message;
    }
  };
}

/** A failed write in words; answers the API gives as JSON get our text. */
export function useQuoteError() {
  const { t } = useTranslation();
  const describe = useQuoteProblem();
  return (caught: unknown): string => {
    const preflight = readPreflight(caught);
    if (preflight) return preflight.problems.map(describe).join(" ");
    if (readStatusConflict(caught)) {
      return t("purchasing:quotes.toast.changed");
    }
    return errorText(caught, t("purchasing:quotes.toast.failed"));
  };
}

/** Previous and next under a list longer than one page. */
export function ListPager({
  page,
  total,
  pageSize,
  onPage,
}: {
  page: number;
  total: number;
  pageSize: number;
  onPage: (page: number) => void;
}) {
  const { t } = useTranslation();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages === 1 && page === 1) return null;
  return (
    <nav
      aria-label={t("purchasing:quotes.list.page", { page, pages })}
      className="flex flex-wrap items-center justify-end gap-2 px-3 py-3 text-muted-foreground text-xs sm:px-4"
    >
      <span role="status">
        {t("purchasing:quotes.list.page", { page, pages })}
      </span>
      <Button
        variant="outline"
        size="sm"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        <ChevronLeft aria-hidden className="rtl:rotate-180" />
        {t("purchasing:quotes.list.previous")}
      </Button>
      <Button
        variant="outline"
        size="sm"
        disabled={page >= pages}
        onClick={() => onPage(page + 1)}
      >
        {t("purchasing:quotes.list.next")}
        <ChevronRight aria-hidden className="rtl:rotate-180" />
      </Button>
    </nav>
  );
}

/** A question before a step that is hard to take back. */
export function ConfirmStep({
  title,
  description,
  action,
  destructive = false,
  open,
  onOpenChange,
  onConfirm,
  pending,
  children,
}: {
  title: string;
  description: string;
  action: string;
  destructive?: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => void;
  pending?: boolean;
  /** A field between the question and the buttons. */
  children?: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children && <div className="px-6 pb-5">{children}</div>}
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="ghost" />}>
            {t("purchasing:quotes.confirm.keep")}
          </AlertDialogClose>
          <Button
            variant={destructive ? "destructive" : "default"}
            loading={pending}
            onClick={onConfirm}
          >
            {action}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCustomerProblem } from "@/components/customers/customer-ui";
import { useDescribeStockProblem } from "@/components/inventory/document-labels";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import type {
  Disposition,
  GoodsTo,
  ReturnAction,
  ReturnDetail,
  ReturnStatus,
} from "@/fetchers/service/returns";
import { cn } from "@/lib/cn";
import {
  type PostingProblem,
  readPreflight,
  readStatusConflict,
} from "@/lib/posting/preflight";

// What the list of returns, a return's page and its dialogs share.

export const RETURN_RECORD = "service_return";
export const RETURN_STATUSES: readonly ReturnStatus[] = [
  "draft",
  "authorized",
  "received",
  "closed",
  "cancelled",
];
export const DISPOSITIONS: readonly Disposition[] = [
  "repair",
  "replace",
  "credit",
  "restock",
  "scrap",
  "no_action",
];

const STATUS_DOT: Record<ReturnStatus, string> = {
  draft: "bg-(--status-backlog)",
  authorized: "bg-(--status-unstarted)",
  received: "bg-(--status-started)",
  closed: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

export function useReturnStatusLabels(): Record<ReturnStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("service:returns.status.draft"),
    authorized: t("service:returns.status.authorized"),
    received: t("service:returns.status.received"),
    closed: t("service:returns.status.closed"),
    cancelled: t("service:returns.status.cancelled"),
  };
}

export function ReturnStatusBadge({ status }: { status: ReturnStatus }) {
  const labels = useReturnStatusLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STATUS_DOT[status])}
      />
      {labels[status]}
    </Badge>
  );
}

export function useDispositionLabels(): Record<Disposition, string> {
  const { t } = useTranslation();
  return {
    repair: t("service:returns.disposition.repair"),
    replace: t("service:returns.disposition.replace"),
    credit: t("service:returns.disposition.credit"),
    restock: t("service:returns.disposition.restock"),
    scrap: t("service:returns.disposition.scrap"),
    no_action: t("service:returns.disposition.no_action"),
  };
}

export function useGoodsLabels(): Record<GoodsTo, string> {
  const { t } = useTranslation();
  return {
    stock: t("service:returns.goods.stock"),
    scrap: t("service:returns.goods.scrap"),
    customer: t("service:returns.goods.customer"),
  };
}

export const returnAllows = (row: ReturnDetail, action: ReturnAction) =>
  row.allowedActions.includes(action);

/** A link to a return's page; give it the content as children. */
export const returnLink = (
  workspaceId: string,
  returnId: string,
  children?: ReactNode,
  className?: string,
): ReactElement<{ className?: string; children?: ReactNode }> => (
  <Link
    to="/dashboard/workspace/$workspaceId/service/returns/$returnId"
    params={{ workspaceId, returnId }}
    className={className}
  >
    {children}
  </Link>
);

/** For a PreflightDialog: what stops or warns about a return, in words. */
export function useDescribeReturnProblem() {
  const { t } = useTranslation();
  const customer = useCustomerProblem();
  const stock = useDescribeStockProblem();
  return (problem: PostingProblem): string => {
    const text = (key: string) => String(problem.values?.[key] ?? "");
    switch (problem.code) {
      case "return_line_decided":
        return t("service:returns.problems.lineDecided", {
          line: text("line"),
        });
      case "return_over_authorized":
        return t("service:returns.problems.overAuthorized", {
          line: text("line"),
          authorized: text("authorized"),
          received: text("received"),
        });
      case "return_lot_unknown":
        return t("service:returns.problems.lotUnknown", {
          item: text("item"),
          lot: text("lot"),
        });
      case "return_over_shipped":
        return t("service:returns.problems.overShipped", {
          item: text("item"),
          shipped: text("shipped"),
          asked: text("asked"),
        });
      case "return_too_late":
        return t("service:returns.problems.tooLate", {
          line: text("line"),
          days: text("days"),
          limit: text("limit"),
        });
      case "return_too_many":
        return t("service:returns.problems.tooMany", {
          item: text("item"),
          asked: text("asked"),
          limit: text("limit"),
        });
      case "return_bin_missing":
        return t("service:returns.problems.binMissing", {
          item: text("item"),
        });
      case "return_bin_available":
        return t("service:returns.problems.binAvailable", {
          item: text("item"),
          bin: text("bin"),
        });
      default:
        return customer(problem) ?? stock(problem);
    }
  };
}

/** A failed write in words. */
export function useReturnError() {
  const { t } = useTranslation();
  const describe = useDescribeReturnProblem();
  return (caught: unknown) => {
    const preflight = readPreflight(caught);
    if (preflight) {
      return preflight.problems.map((problem) => describe(problem)).join(" ");
    }
    return readStatusConflict(caught)
      ? t("service:returns.movedOn")
      : errorText(caught, t("service:saveError"));
  };
}

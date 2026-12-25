import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import type {
  BillLine,
  BillProblem,
  BillStatus,
  BillSummary,
} from "@/fetchers/finance/bills";
import { cn } from "@/lib/cn";
import { HttpError } from "@/lib/http-error";
import { formatAmount } from "../price";
import { trimZeros } from "../quote-ui";

export const BILL_STATUSES = [
  "draft",
  "matched",
  "approved",
  "void",
] as const satisfies readonly BillStatus[];

const STATUS_DOT: Record<BillStatus, string> = {
  draft: "bg-(--status-backlog)",
  matched: "bg-(--status-started)",
  approved: "bg-(--status-completed)",
  void: "bg-(--status-cancelled)",
};

export function useBillStatusLabels(): Record<BillStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("purchasing:bills.status.draft"),
    matched: t("purchasing:bills.status.matched"),
    approved: t("purchasing:bills.status.approved"),
    void: t("purchasing:bills.status.void"),
  };
}

/** What a credit's line is for, in words. */
export function useCreditReasonLabels(): Record<
  NonNullable<BillLine["creditReason"]>,
  string
> {
  const { t } = useTranslation();
  return {
    returned: t("purchasing:bills.credit.reasons.returned"),
    not_received: t("purchasing:bills.credit.reasons.notReceived"),
    price: t("purchasing:bills.credit.reasons.price"),
    fee: t("purchasing:bills.credit.reasons.fee"),
  };
}

/** An amount as it counts against what is owed: a credit is below zero. */
export const owedAmount = (kind: BillSummary["kind"], amount: string) =>
  kind === "credit" && Number(amount) !== 0 ? `-${amount}` : amount;

/** The status, plus "Credit", "Mismatch" or "Paid" when they say more. */
export function BillStatusBadge({
  bill,
}: {
  bill: {
    kind: BillSummary["kind"];
    status: BillStatus;
    matchResult: "ok" | "mismatch" | null;
    paidOn: string | null;
  };
}) {
  const { t } = useTranslation();
  const labels = useBillStatusLabels();
  return (
    <>
      {bill.kind === "credit" && (
        <Badge variant="info">{t("purchasing:bills.credit.badge")}</Badge>
      )}
      <Badge variant="outline" className="gap-1.5 font-medium">
        <span
          aria-hidden
          className={cn("size-1.5 rounded-full", STATUS_DOT[bill.status])}
        />
        {labels[bill.status]}
      </Badge>
      {bill.status === "matched" && bill.matchResult === "mismatch" && (
        <Badge variant="warning">{t("purchasing:bills.mismatch")}</Badge>
      )}
      {bill.status === "approved" && bill.paidOn && (
        <Badge variant="success">
          {bill.kind === "credit"
            ? t("purchasing:bills.credit.used")
            : t("purchasing:bills.paid")}
        </Badge>
      )}
    </>
  );
}

export const billLink = (
  workspaceId: string,
  billId: string,
  children?: ReactNode,
) => (
  <Link
    to="/dashboard/workspace/$workspaceId/purchasing/bills/$billId"
    params={{ workspaceId, billId }}
  >
    {children}
  </Link>
);

/** A match problem of a line in words. */
export function useBillProblem() {
  const { t, i18n } = useTranslation();
  return (problem: BillProblem, currency: string): string => {
    const values = problem.values ?? {};
    const money = (value: string | undefined) =>
      value ? formatAmount(value, currency, i18n.language, 6) : "";
    switch (problem.code) {
      case "receipt_voided":
        return t("purchasing:bills.problems.receiptVoided");
      case "receipt_other_order":
        return t("purchasing:bills.problems.receiptOtherOrder");
      case "not_received":
        return t("purchasing:bills.problems.notReceived");
      case "quantity_over_received":
        return t("purchasing:bills.problems.overReceived", {
          billed: values.billed ?? "",
          received: values.received ?? "",
        });
      case "price_above_receipt":
        return t("purchasing:bills.problems.priceAbove", {
          billPrice: money(values.billPrice),
          receiptPrice: money(values.receiptPrice),
        });
      case "price_below_receipt":
        return t("purchasing:bills.problems.priceBelow", {
          billPrice: money(values.billPrice),
          receiptPrice: money(values.receiptPrice),
        });
      case "credit_over_returned":
        return t("purchasing:bills.problems.creditOverReturned", {
          credited: trimZeros(values.credited),
          left: trimZeros(values.left),
        });
      case "credit_over_billed":
        return t("purchasing:bills.problems.creditOverBilled", {
          credited: trimZeros(values.credited),
          left: trimZeros(values.left),
        });
      case "credit_over_bill":
        return t("purchasing:bills.problems.creditOverBill", {
          credited: money(values.credited),
          left: money(values.left),
        });
      case "credit_return_again":
        return t("purchasing:bills.problems.creditReturnAgain", {
          number: values.number ?? "",
        });
      default:
        return t("purchasing:bills.problems.other");
    }
  };
}

/** Whether an approval was refused because the bill doesn't match. */
export function isMismatchRefusal(caught: unknown) {
  return caught instanceof HttpError && caught.status === 409;
}

export function useBillError() {
  const { t } = useTranslation();
  return (caught: unknown) => {
    // Signature refusals come as JSON: { code, message }.
    if (caught instanceof HttpError && caught.message.startsWith("{")) {
      try {
        const body = JSON.parse(caught.message) as { message?: unknown };
        if (typeof body.message === "string") return body.message;
      } catch {
        // Not JSON after all: the text as it came.
      }
    }
    return errorText(caught, t("purchasing:bills.toast.failed"));
  };
}

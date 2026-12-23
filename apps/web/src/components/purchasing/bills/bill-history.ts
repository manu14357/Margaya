import { useTranslation } from "react-i18next";
import type { BillSummary } from "@/fetchers/finance/bills";
import { useDay } from "../quote-ui";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** How the shared history tells the own steps of a bill or a credit. */
export function useBillHistory(kind: BillSummary["kind"]) {
  const { t } = useTranslation();
  const day = useDay();
  /** The steps a credit says in its own words. */
  const describeCredit = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    switch (action) {
      case "created":
        return t("purchasing:bills.credit.history.created");
      case "updated":
        return t("purchasing:bills.credit.history.updated");
      case "matched":
        return changes.result === "mismatch"
          ? t("purchasing:bills.credit.history.matchedMismatch")
          : t("purchasing:bills.credit.history.matched");
      case "approved":
        return t("purchasing:bills.credit.history.approved");
      case "approved_override":
        return t("purchasing:bills.credit.history.approvedOverride", {
          reason: text(changes.reason),
        });
      case "marked_paid":
        return t("purchasing:bills.credit.history.markedUsed", {
          date: changes.paidOn ? day(text(changes.paidOn)) : "",
        });
      case "paid_cleared":
        return t("purchasing:bills.credit.history.usedCleared");
      case "voided":
        return t("purchasing:bills.credit.history.voided", {
          reason: text(changes.reason),
        });
      default:
        return null;
    }
  };
  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const own = kind === "credit" ? describeCredit(action, changes) : null;
    if (own) return own;
    switch (action) {
      case "created":
        return t("purchasing:bills.history.created");
      case "updated":
        return t("purchasing:bills.history.updated");
      case "lines_added":
        return t("purchasing:bills.history.linesAdded", {
          count: Number(changes.lines) || 0,
        });
      case "line_updated":
        return t("purchasing:bills.history.lineUpdated", {
          line: text(changes.line),
        });
      case "line_removed":
        return t("purchasing:bills.history.lineRemoved", {
          line: text(changes.line),
        });
      case "matched":
        return changes.result === "mismatch"
          ? t("purchasing:bills.history.matchedMismatch")
          : t("purchasing:bills.history.matched");
      case "approved":
        return t("purchasing:bills.history.approved");
      case "approved_override":
        return t("purchasing:bills.history.approvedOverride", {
          reason: text(changes.reason),
        });
      case "marked_paid":
        return t("purchasing:bills.history.markedPaid", {
          date: changes.paidOn ? day(text(changes.paidOn)) : "",
        });
      case "paid_cleared":
        return t("purchasing:bills.history.paidCleared");
      case "voided":
        return t("purchasing:bills.history.voided", {
          reason: text(changes.reason),
        });
      default:
        return null;
    }
  };
  return { describeAction };
}

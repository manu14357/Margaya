import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { ExpenseStatus } from "@/fetchers/costing/costing";

const VARIANT = {
  submitted: "info",
  approved: "success",
  rejected: "error",
  withdrawn: "outline",
  voided: "outline",
} as const satisfies Record<ExpenseStatus, string>;

export function useExpenseStatusLabels(): Record<ExpenseStatus, string> {
  const { t } = useTranslation();
  return {
    submitted: t("costing:expenseStatus.submitted"),
    approved: t("costing:expenseStatus.approved"),
    rejected: t("costing:expenseStatus.rejected"),
    withdrawn: t("costing:expenseStatus.withdrawn"),
    voided: t("costing:expenseStatus.voided"),
  };
}

/** An expense's state, in words (the colour only repeats it). */
export function ExpenseStatusBadge({
  status,
  className,
}: {
  status: ExpenseStatus;
  className?: string;
}) {
  const labels = useExpenseStatusLabels();
  return (
    <Badge variant={VARIANT[status]} size="sm" className={className}>
      {labels[status]}
    </Badge>
  );
}

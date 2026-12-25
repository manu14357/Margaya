import type { TFunction } from "i18next";
import type { PostingProblem } from "@/lib/posting/preflight";

/**
 * Our own sentence for a purchase order or expense over its project's
 * budget; the API's text for unknown codes. No amount: people without cost
 * rights meet these too.
 */
export function budgetProblemText(t: TFunction, problem: PostingProblem) {
  const project = String(problem.values?.project ?? "");
  const blocked = problem.severity === "block";
  switch (problem.code) {
    case "budget_total_exceeded":
      return blocked
        ? t("costing:budgetProblems.totalBlocked", { project })
        : t("costing:budgetProblems.total", { project });
    case "budget_expense_exceeded":
      return blocked
        ? t("costing:budgetProblems.expenseBlocked", { project })
        : t("costing:budgetProblems.expense", { project });
    case "budget_material_exceeded":
      return blocked
        ? t("costing:budgetProblems.materialBlocked", { project })
        : t("costing:budgetProblems.material", { project });
    case "budget_not_checked":
      return t("costing:budgetProblems.notChecked", {
        project,
        currency: String(problem.values?.currency ?? ""),
      });
    default:
      return problem.message;
  }
}

import type { TFunction } from "i18next";
import { formatCostDate } from "@/lib/costing/dates";
import type { PostingProblem } from "@/lib/posting/preflight";

/**
 * Our own sentence for a lock warning; the API's text for unknown codes.
 * The API sends the lock date as "2026-12-01"; it reads with its year.
 */
export function lockWarningText(t: TFunction, problem: PostingProblem) {
  const count = Number(problem.values?.count ?? 0);
  const raw = String(problem.values?.date ?? "");
  // No locale given: the app's current language.
  const date = raw ? formatCostDate(raw, undefined, { withYear: true }) : raw;
  if (problem.code === "running_timers") {
    return t("costing:lockWarnings.runningTimers", { count, date });
  }
  if (problem.code === "pending_expenses") {
    return t("costing:lockWarnings.pendingExpenses", { count, date });
  }
  return problem.message;
}

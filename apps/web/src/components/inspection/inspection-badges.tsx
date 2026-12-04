import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { InspectionRunSummary } from "@/fetchers/inspection/inspection";
import { pageErrorMessage } from "@/lib/pages/page-errors";

/** The API's plain-text reason for an expected failure, else the fallback. */
export function inspectionError(error: unknown, fallback: string) {
  return pageErrorMessage(error) ?? fallback;
}

/** Pass or fail with the score, or the run's status before completion. */
export function InspectionResultBadge({
  run,
}: {
  run: Pick<InspectionRunSummary, "status" | "outcome" | "score">;
}) {
  const { t } = useTranslation();
  if (run.status === "completed" && run.outcome) {
    const label =
      run.outcome === "pass"
        ? t("inspections:outcome.pass")
        : t("inspections:outcome.fail");
    return (
      <Badge variant={run.outcome === "pass" ? "success" : "error"}>
        {run.score === null
          ? label
          : t("inspections:outcome.withScore", {
              outcome: label,
              score: run.score,
            })}
      </Badge>
    );
  }
  return (
    <Badge variant={run.status === "in_progress" ? "info" : "outline"}>
      {run.status === "in_progress"
        ? t("inspections:status.inProgress")
        : t("inspections:status.pending")}
    </Badge>
  );
}

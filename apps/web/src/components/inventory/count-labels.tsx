import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import type {
  StockCountStatus,
  StockCountSummary,
} from "@/fetchers/inventory/counts";
import { cn } from "@/lib/cn";

const STATUS_DOT: Record<StockCountStatus, string> = {
  draft: "bg-muted-foreground/50",
  counting: "bg-(--status-started)",
  confirmed: "bg-info",
  in_approval: "bg-warning",
  posted: "bg-(--status-completed)",
  cancelled: "bg-muted-foreground/50",
};

export function useCountStatusLabels(): Record<StockCountStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("inventory:counts.status.draft"),
    counting: t("inventory:counts.status.counting"),
    confirmed: t("inventory:counts.status.confirmed"),
    in_approval: t("inventory:counts.status.in_approval"),
    posted: t("inventory:counts.status.posted"),
    cancelled: t("inventory:counts.status.cancelled"),
  };
}

export function CountStatusBadge({ status }: { status: StockCountStatus }) {
  const labels = useCountStatusLabels();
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

/** "12 of 40 counted", with a bar. */
export function CountProgress({
  progress,
  className,
}: {
  progress: StockCountSummary["progress"];
  className?: string;
}) {
  const { t } = useTranslation();
  const label = t("inventory:counts.progress", {
    counted: progress.counted,
    count: progress.lines,
  });
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <span className="font-medium text-sm tabular-nums">{label}</span>
      <Progress
        aria-label={label}
        max={Math.max(progress.lines, 1)}
        value={progress.counted}
      />
    </div>
  );
}

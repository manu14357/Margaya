import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type { EstimateStatus, ServiceJobStatus } from "@/fetchers/service/jobs";
import { cn } from "@/lib/cn";

// The statuses of service jobs and their estimates, the same on every
// screen that shows them.

const JOB_DOT: Record<ServiceJobStatus, string> = {
  open: "bg-(--status-unstarted)",
  in_progress: "bg-(--status-started)",
  on_hold: "bg-warning",
  completed: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

const ESTIMATE_DOT: Record<EstimateStatus, string> = {
  none: "bg-(--status-backlog)",
  draft: "bg-(--status-backlog)",
  sent: "bg-(--status-started)",
  approved: "bg-(--status-completed)",
  declined: "bg-(--status-cancelled)",
};

export function useServiceJobStatusLabels(): Record<ServiceJobStatus, string> {
  const { t } = useTranslation();
  return {
    open: t("service:jobs.status.open"),
    in_progress: t("service:jobs.status.inProgress"),
    on_hold: t("service:jobs.status.onHold"),
    completed: t("service:jobs.status.completed"),
    cancelled: t("service:jobs.status.cancelled"),
  };
}

export function useEstimateStatusLabels(): Record<EstimateStatus, string> {
  const { t } = useTranslation();
  return {
    none: t("service:jobs.estimate.status.none"),
    draft: t("service:jobs.estimate.status.draft"),
    sent: t("service:jobs.estimate.status.sent"),
    approved: t("service:jobs.estimate.status.approved"),
    declined: t("service:jobs.estimate.status.declined"),
  };
}

function DotBadge({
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
      <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dot)} />
      {label}
    </Badge>
  );
}

export function ServiceJobStatusBadge({
  status,
  className,
}: {
  status: ServiceJobStatus;
  className?: string;
}) {
  const labels = useServiceJobStatusLabels();
  return (
    <DotBadge
      dot={JOB_DOT[status]}
      label={labels[status]}
      className={className}
    />
  );
}

export function EstimateStatusBadge({
  status,
  className,
}: {
  status: EstimateStatus;
  className?: string;
}) {
  const labels = useEstimateStatusLabels();
  return (
    <DotBadge
      dot={ESTIMATE_DOT[status]}
      label={labels[status]}
      className={className}
    />
  );
}

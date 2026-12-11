import { compareDecimal } from "@margaya/apps";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { Badge } from "@/components/ui/badge";
import type {
  OperationStatus,
  WorkOrderStatus,
} from "@/fetchers/production/work-orders";
import { cn } from "@/lib/cn";

// The statuses of work orders and operations, and how far the pieces are.
// Every Production screen shows them with these.

const ORDER_DOT: Record<WorkOrderStatus, string> = {
  draft: "bg-(--status-backlog)",
  released: "bg-(--status-unstarted)",
  in_progress: "bg-(--status-started)",
  paused: "bg-warning",
  completed: "bg-(--status-completed)",
  closed: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

const OPERATION_DOT: Record<OperationStatus, string> = {
  waiting: "bg-(--status-backlog)",
  ready: "bg-(--status-unstarted)",
  in_progress: "bg-(--status-started)",
  paused: "bg-warning",
  done: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

export function useWorkOrderStatusLabels(): Record<WorkOrderStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("production:status.draft"),
    released: t("production:status.released"),
    in_progress: t("production:status.in_progress"),
    paused: t("production:status.paused"),
    completed: t("production:status.completed"),
    closed: t("production:status.closed"),
    cancelled: t("production:status.cancelled"),
  };
}

export function useOperationStatusLabels(): Record<OperationStatus, string> {
  const { t } = useTranslation();
  return {
    waiting: t("production:status.operation.waiting"),
    ready: t("production:status.operation.ready"),
    in_progress: t("production:status.operation.in_progress"),
    paused: t("production:status.operation.paused"),
    done: t("production:status.operation.done"),
    cancelled: t("production:status.operation.cancelled"),
  };
}

function StatusBadge({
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
      <span aria-hidden className={cn("size-1.5 rounded-full", dot)} />
      {label}
    </Badge>
  );
}

export function WorkOrderStatusBadge({
  status,
  className,
}: {
  status: WorkOrderStatus;
  className?: string;
}) {
  const labels = useWorkOrderStatusLabels();
  return (
    <StatusBadge
      dot={ORDER_DOT[status]}
      label={labels[status]}
      className={className}
    />
  );
}

export function OperationStatusBadge({
  status,
  className,
}: {
  status: OperationStatus;
  className?: string;
}) {
  const labels = useOperationStatusLabels();
  return (
    <StatusBadge
      dot={OPERATION_DOT[status]}
      label={labels[status]}
      className={className}
    />
  );
}

const share = (part: string, whole: number) =>
  whole > 0 ? Math.min(100, Math.max(0, (Number(part) / whole) * 100)) : 0;

/**
 * "40 of 100 pcs", with a thin bar: good pieces, then scrapped ones. The bar
 * grows past the target only in its numbers.
 */
export function QuantityProgress({
  good,
  scrapped,
  target,
  unit,
  className,
}: {
  good: string;
  scrapped: string;
  target: string;
  unit: string;
  className?: string;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const whole = Math.max(Number(target), Number(good) + Number(scrapped));
  const values = {
    good: format(good),
    target: format(target),
    scrapped: format(scrapped),
    unit,
  };
  const lost = compareDecimal(scrapped, "0") > 0;
  return (
    <div className={cn("min-w-0 space-y-1", className)}>
      <p className="flex flex-wrap items-baseline gap-x-2 text-xs tabular-nums">
        <span>{t("production:status.progress", values)}</span>
        {lost && (
          <span className="text-destructive-foreground">
            {t("production:status.scrapped", values)}
          </span>
        )}
      </p>
      <div
        role="img"
        aria-label={t("production:status.progressLabel", values)}
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted"
      >
        <span
          className="h-full bg-(--status-completed)"
          style={{ width: `${share(good, whole)}%` }}
        />
        <span
          className="h-full bg-destructive"
          style={{ width: `${share(scrapped, whole)}%` }}
        />
      </div>
    </div>
  );
}

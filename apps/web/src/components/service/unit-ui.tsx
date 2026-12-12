import { Link } from "@tanstack/react-router";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import type {
  UnitAction,
  UnitDetail,
  UnitStatus,
  UnitWarrantyFilter,
} from "@/fetchers/service/units";
import { cn } from "@/lib/cn";

// What the unit list, the unit page and its dialogs share.

export const UNIT_RECORD = "service_unit";
export const UNIT_STATUSES: readonly UnitStatus[] = [
  "in_service",
  "at_depot",
  "returned",
  "retired",
];
export const WARRANTY_FILTERS: readonly UnitWarrantyFilter[] = [
  "covered",
  "ending",
  "expired",
];

const STATUS_DOT: Record<UnitStatus, string> = {
  in_service: "bg-(--status-completed)",
  at_depot: "bg-(--status-started)",
  returned: "bg-(--status-unstarted)",
  retired: "bg-(--status-cancelled)",
};

export function useUnitStatusLabels(): Record<UnitStatus, string> {
  const { t } = useTranslation();
  return {
    in_service: t("service:units.status.in_service"),
    at_depot: t("service:units.status.at_depot"),
    returned: t("service:units.status.returned"),
    retired: t("service:units.status.retired"),
  };
}

export function UnitStatusBadge({
  status,
  className,
}: {
  status: UnitStatus;
  className?: string;
}) {
  const labels = useUnitStatusLabels();
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-medium", className)}>
      <span
        aria-hidden
        className={cn("size-1.5 rounded-full", STATUS_DOT[status])}
      />
      {labels[status]}
    </Badge>
  );
}

export const unitAllows = (unit: UnitDetail, action: UnitAction) =>
  unit.allowedActions.includes(action);

type LinkElement = ReactElement<{ className?: string; children?: ReactNode }>;

/** A link to a unit's page; give it the content as children. */
export const unitLink = (
  workspaceId: string,
  unitId: string,
  children?: ReactNode,
  className?: string,
): LinkElement => (
  <Link
    to="/dashboard/workspace/$workspaceId/service/units/$unitId"
    params={{ workspaceId, unitId }}
    className={className}
  >
    {children}
  </Link>
);

export const jobLink = (
  workspaceId: string,
  jobId: string,
  children?: ReactNode,
  className?: string,
): LinkElement => (
  <Link
    to="/dashboard/workspace/$workspaceId/service/jobs/$jobId"
    params={{ workspaceId, jobId }}
    className={className}
  >
    {children}
  </Link>
);

/** Text of one line: "Pump 200 · SN-0042" reads better without the dot alone. */
export const joined = (...parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join(" · ");

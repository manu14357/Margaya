import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/cn";

export const LOT_STATUSES = ["available", "on_hold", "rejected"] as const;
export type LotStatus = (typeof LOT_STATUSES)[number];

const STATUS_DOT: Record<LotStatus, string> = {
  available: "bg-(--status-completed)",
  on_hold: "bg-(--status-started)",
  rejected: "bg-(--status-cancelled)",
};

export function useLotStatusLabels(): Record<LotStatus, string> {
  const { t } = useTranslation();
  return {
    available: t("lots:list.status.available"),
    on_hold: t("lots:list.status.on_hold"),
    rejected: t("lots:list.status.rejected"),
  };
}

/** Whether a lot may be used: available, on hold or rejected. */
export function LotStatusBadge({ status }: { status: LotStatus }) {
  const labels = useLotStatusLabels();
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

/** A lot number that opens the lot's page. */
export function LotLink({
  workspaceId,
  lotId,
  number,
  className,
  children,
}: {
  workspaceId: string;
  lotId: string;
  number: string;
  className?: string;
  /** Shown instead of the number. */
  children?: ReactNode;
}) {
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/lots/lot/$lotId"
      params={{ workspaceId, lotId }}
      className={cn(
        "rounded-sm font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className,
      )}
    >
      {children ?? number}
    </Link>
  );
}

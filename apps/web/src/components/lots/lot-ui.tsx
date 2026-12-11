import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { inventoryErrorText } from "@/components/inventory/count-errors";
import { useDay } from "@/components/purchasing/quote-ui";
import { Badge } from "@/components/ui/badge";
import type { LotHold, LotKind, LotSummary } from "@/fetchers/lots/lots";
import type { RecallStatus } from "@/fetchers/lots/recalls";
import { cn } from "@/lib/cn";

// What the lot and recall screens share: record types, labels, marks.

export const LOT_RECORD = "inventory_lot";
export const RECALL_RECORD = "lot_recall";

/** Where a record page's back arrow and an empty search go. */
export const lotsLink = (workspaceId: string, tab: "lots" | "recalls") => (
  <Link
    to="/dashboard/workspace/$workspaceId/lots"
    params={{ workspaceId }}
    search={{ tab }}
  />
);

/** A lot's page, as the link a list row fills. */
export const lotPageLink = (workspaceId: string, lotId: string) => (
  <Link
    to="/dashboard/workspace/$workspaceId/lots/lot/$lotId"
    params={{ workspaceId, lotId }}
  />
);

export const recallLink = (
  workspaceId: string,
  recallId: string,
  children?: React.ReactNode,
) => (
  <Link
    to="/dashboard/workspace/$workspaceId/lots/recalls/$recallId"
    params={{ workspaceId, recallId }}
  >
    {children}
  </Link>
);

export const allows = <Action extends string>(
  record: { allowedActions: readonly Action[] },
  action: Action,
) => record.allowedActions.includes(action);

export function useLotKindLabels(): Record<LotKind, string> {
  const { t } = useTranslation();
  return {
    batch: t("lots:list.kind.batch"),
    serial: t("lots:list.kind.serial"),
  };
}

export function useHoldSourceLabels(): Record<LotHold["source"], string> {
  const { t } = useTranslation();
  return {
    manual: t("lots:page.holds.sources.manual"),
    recall: t("lots:page.holds.sources.recall"),
    quality: t("lots:page.holds.sources.quality"),
    inspection: t("lots:page.holds.sources.inspection"),
  };
}

/** What the server said about a refused change, or a plain sentence. */
export function useLotError() {
  const { t } = useTranslation();
  return (error: unknown) =>
    inventoryErrorText(error, t("lots:page.toast.error"));
}

/** The last good day, in colour once it is near or over. */
export function ExpiryMark({
  lot,
  className,
}: {
  lot: Pick<LotSummary, "expiresOn" | "expiry">;
  className?: string;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (!lot.expiresOn) return null;
  const date = day(lot.expiresOn);
  return (
    <span
      className={cn(
        "text-muted-foreground text-xs tabular-nums",
        lot.expiry === "expired" && "font-medium text-destructive-foreground",
        lot.expiry === "soon" && "font-medium text-warning-foreground",
        className,
      )}
    >
      {lot.expiry === "expired"
        ? t("lots:list.expiredOn", { date })
        : t("lots:list.expiresOn", { date })}
    </span>
  );
}

export const RECALL_STATUSES = ["open", "closed"] as const;

export function useRecallStatusLabels(): Record<RecallStatus, string> {
  const { t } = useTranslation();
  return {
    open: t("lots:recalls.status.open"),
    closed: t("lots:recalls.status.closed"),
  };
}

export function RecallStatusBadge({ status }: { status: RecallStatus }) {
  const labels = useRecallStatusLabels();
  return (
    <Badge variant="outline" className="gap-1.5 font-medium">
      <span
        aria-hidden
        className={cn(
          "size-1.5 rounded-full",
          status === "open"
            ? "bg-(--status-started)"
            : "bg-(--status-completed)",
        )}
      />
      {labels[status]}
    </Badge>
  );
}

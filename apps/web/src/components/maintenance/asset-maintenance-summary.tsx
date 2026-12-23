import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useAssetMaintenanceSummary } from "@/hooks/queries/maintenance/use-maintenance";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDay } from "@/lib/maintenance/datetime";
import { DownBadge, PropertyRow, useFormatMinutes } from "./maintenance-common";

/**
 * An asset's maintenance at a glance, for the asset detail page: whether its
 * work center is down, open orders, the next preventive order and repair
 * time. Nothing at all while the Maintenance app is off or unreadable.
 */
export default function AssetMaintenanceSummary({
  workspaceId,
  assetId,
}: {
  workspaceId: string;
  assetId: string;
}) {
  const { t, i18n } = useTranslation();
  const apps = useWorkspaceApps(workspaceId);
  const { canReadMaintenance, canReadWorkCenters } = useWorkspacePermission();
  const readable = apps.isEnabled("maintenance") && canReadMaintenance();
  const summary = useAssetMaintenanceSummary(assetId, readable);
  const minutes = useFormatMinutes();
  if (!readable) return null;

  return (
    <section className="space-y-2" aria-labelledby={`${assetId}-maintenance`}>
      <h2 id={`${assetId}-maintenance`} className="font-medium text-sm">
        {t("maintenance:summary.title")}
      </h2>
      {summary.isPending ? (
        <p className="text-muted-foreground text-xs">
          {t("maintenance:common.loading")}
        </p>
      ) : summary.isError ? (
        <p role="alert" className="text-destructive text-xs">
          {t("maintenance:summary.loadError")}
        </p>
      ) : (
        <dl className="divide-y divide-border/60 rounded-lg border bg-card px-3">
          {summary.data.workCenter && (
            <PropertyRow label={t("maintenance:orderForm.workCenter")}>
              <span className="flex min-w-0 flex-wrap items-center gap-1.5">
                {canReadWorkCenters() ? (
                  <Link
                    to="/dashboard/workspace/$workspaceId/maintenance/work-centers/$workCenterId"
                    params={{
                      workspaceId,
                      workCenterId: summary.data.workCenter.id,
                    }}
                    className="truncate rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {summary.data.workCenter.name}
                  </Link>
                ) : (
                  <span className="truncate">
                    {summary.data.workCenter.name}
                  </span>
                )}
                <DownBadge down={summary.data.down} />
              </span>
            </PropertyRow>
          )}
          <PropertyRow label={t("maintenance:summary.openOrders")}>
            <span className="tabular-nums">{summary.data.openOrders}</span>
          </PropertyRow>
          <PropertyRow label={t("maintenance:summary.next")}>
            {summary.data.nextPlanned
              ? `${summary.data.nextPlanned.name} · ${formatDay(summary.data.nextPlanned.date, i18n.language)}`
              : "—"}
          </PropertyRow>
          <PropertyRow label={t("maintenance:summary.mttr")}>
            {minutes(summary.data.mttrMinutes)}
          </PropertyRow>
        </dl>
      )}
    </section>
  );
}

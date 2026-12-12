import { Link, type LinkProps } from "@tanstack/react-router";
import {
  ChevronRight,
  CircleCheck,
  Factory,
  type LucideIcon,
  Package,
  PackageCheck,
  RefreshCw,
  ShieldAlert,
  Truck,
  UserRoundCheck,
  Wrench,
} from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import usePlantSummary, {
  type PlantSummary,
} from "@/hooks/queries/home/use-plant-summary";
import { useMyWorkSummary } from "@/hooks/queries/task-query/use-my-work-summary";

// The plant dashboard: what needs a look today on the floor, one tile per
// app that is on and that the person may read. Counts only, never money.
// Live: module hints refetch the counts (plant-realtime.ts).

type TileProps = {
  to: LinkProps["to"];
  params: Record<string, string>;
  search?: Record<string, string>;
  icon: LucideIcon;
  tone: string;
  title: string;
  /** The headline count; null shows `calm` instead. */
  value: number | null;
  caption: string;
  calm: string;
  late?: number;
  loading?: boolean;
  testId: string;
};

function PlantTile({
  to,
  params,
  search,
  icon: Icon,
  tone,
  title,
  value,
  caption,
  calm,
  late = 0,
  loading,
  testId,
}: TileProps) {
  const { t } = useTranslation();
  const quiet = !loading && !value && late === 0;
  return (
    <Card
      render={
        <Link
          to={to}
          params={params as never}
          search={search as never}
          data-plant-tile={testId}
        />
      }
      className="group relative w-full min-w-0 gap-2 overflow-hidden rounded-xl px-3.5 py-3 shadow-xs outline-none transition-[background-color,box-shadow,translate] hover:-translate-y-px hover:shadow-sm focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
      style={{ "--tile-tone": tone } as CSSProperties}
    >
      <span className="flex items-center gap-2">
        <span
          aria-hidden
          className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[color-mix(in_srgb,var(--tile-tone)_14%,transparent)] text-(--tile-tone)"
        >
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1 truncate font-medium text-sm">
          {title}
        </span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground/60 transition-transform group-hover:translate-x-0.5 rtl:rotate-180"
          aria-hidden
        />
      </span>
      <span className="flex min-h-8 flex-wrap items-end gap-x-2 gap-y-1 text-muted-foreground text-xs">
        {loading ? (
          <Skeleton className="h-6 w-16" />
        ) : quiet ? (
          <span className="flex items-center gap-1.5">
            <CircleCheck
              aria-hidden
              className="size-4 text-(--status-completed)"
            />
            {calm}
          </span>
        ) : (
          <>
            <span className="flex items-baseline gap-1.5">
              <span className="font-semibold text-(--tile-tone) text-2xl tabular-nums leading-none">
                {value ?? 0}
              </span>
              <span>{caption}</span>
            </span>
            {late > 0 && (
              <span className="rounded-full bg-destructive/10 px-1.5 py-0.5 font-medium text-[11px] text-destructive-foreground">
                {t("home:plant.late", { count: late })}
              </span>
            )}
          </>
        )}
      </span>
    </Card>
  );
}

/** The tiles the summary allows, in the plant's order. */
function plantTiles(
  workspaceId: string,
  summary: PlantSummary,
  t: (key: string) => string,
): TileProps[] {
  const params = { workspaceId };
  const tiles: TileProps[] = [];
  if (summary.workOrders) {
    tiles.push({
      testId: "workOrders",
      to: "/dashboard/workspace/$workspaceId/production",
      params,
      search: {
        tab: "orders",
        status: summary.workOrders.late > 0 ? "late" : "open",
      },
      icon: Factory,
      tone: "var(--area-production)",
      title: t("home:plant.tiles.workOrders.title"),
      value: summary.workOrders.dueToday,
      late: summary.workOrders.late,
      caption: t("home:plant.tiles.workOrders.caption"),
      calm: t("home:plant.tiles.workOrders.calm"),
    });
  }
  if (summary.machinesDown) {
    tiles.push({
      testId: "machinesDown",
      to: "/dashboard/workspace/$workspaceId/maintenance",
      params,
      search: { tab: "workCenters" },
      icon: Wrench,
      tone: "var(--area-maintenance)",
      title: t("home:plant.tiles.machines.title"),
      value: summary.machinesDown.count,
      caption: t("home:plant.tiles.machines.caption"),
      calm: t("home:plant.tiles.machines.calm"),
    });
  }
  if (summary.stockBelow) {
    tiles.push({
      testId: "stockBelow",
      to: "/dashboard/workspace/$workspaceId/inventory",
      params,
      search: { tab: "stock", view: "below" },
      icon: Package,
      tone: "var(--area-inventory)",
      title: t("home:plant.tiles.stock.title"),
      value: summary.stockBelow.count,
      caption: t("home:plant.tiles.stock.caption"),
      calm: t("home:plant.tiles.stock.calm"),
    });
  }
  if (summary.openNcrs) {
    tiles.push({
      testId: "openNcrs",
      to: "/dashboard/workspace/$workspaceId/quality",
      params,
      search: { tab: "issues" },
      icon: ShieldAlert,
      tone: "var(--area-quality)",
      title: t("home:plant.tiles.ncrs.title"),
      value: summary.openNcrs.count,
      caption: t("home:plant.tiles.ncrs.caption"),
      calm: t("home:plant.tiles.ncrs.calm"),
    });
  }
  if (summary.salesToShip) {
    tiles.push({
      testId: "salesToShip",
      to: "/dashboard/workspace/$workspaceId/sales",
      params,
      search: {
        tab: "orders",
        status: summary.salesToShip.late > 0 ? "late" : "to_ship",
      },
      icon: Truck,
      tone: "var(--area-sales)",
      title: t("home:plant.tiles.ship.title"),
      value: summary.salesToShip.dueToday,
      late: summary.salesToShip.late,
      caption: t("home:plant.tiles.ship.caption"),
      calm: t("home:plant.tiles.ship.calm"),
    });
  }
  if (summary.deliveriesDue) {
    tiles.push({
      testId: "deliveriesDue",
      to: "/dashboard/workspace/$workspaceId/purchasing",
      params,
      search: {
        tab: "orders",
        status: summary.deliveriesDue.late > 0 ? "late" : "open",
      },
      icon: PackageCheck,
      tone: "var(--area-purchasing)",
      title: t("home:plant.tiles.deliveries.title"),
      value: summary.deliveriesDue.dueToday,
      late: summary.deliveriesDue.late,
      caption: t("home:plant.tiles.deliveries.caption"),
      calm: t("home:plant.tiles.deliveries.calm"),
    });
  }
  return tiles;
}

const GRID =
  "grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4";

function MyWorkTile({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation();
  const work = useMyWorkSummary(workspaceId);
  const { assignedOpen, overdue } = work.summary.counts;
  return (
    <PlantTile
      testId="myWork"
      to="/dashboard/workspace/$workspaceId/my-work"
      params={{ workspaceId }}
      icon={UserRoundCheck}
      tone="var(--area-work)"
      title={t("home:plant.tiles.myWork.title")}
      value={work.isUnavailable ? null : assignedOpen}
      late={overdue}
      loading={work.isLoading}
      caption={t("home:plant.tiles.myWork.caption")}
      calm={t("home:plant.tiles.myWork.calm")}
    />
  );
}

export type PlantDashboardProps = {
  workspaceId: string;
  /**
   * The person's own work as the last tile (the manufacturing home); the
   * Home widget leaves it out, since the focus strip above shows it.
   */
  withMyWork?: boolean;
  /** Shown when no plant tile is allowed; null renders nothing. */
  empty?: ReactNode;
};

/**
 * The tiles grid, with loading, error, no-access and live states. Renders
 * `empty` (default nothing) when no plant app the person may read is on.
 */
export function PlantDashboard({
  workspaceId,
  withMyWork = false,
  empty = null,
}: PlantDashboardProps) {
  const { t } = useTranslation();
  const query = usePlantSummary({ workspaceId });

  if (query.isPending) {
    return (
      <div className={GRID} aria-busy="true" data-plant-state="loading">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-[76px] rounded-xl" />
        ))}
      </div>
    );
  }
  if (!query.data) {
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-4 py-3 text-muted-foreground text-sm"
        data-plant-state="error"
      >
        <span>{t("home:plant.loadError")}</span>
        <Button
          variant="outline"
          size="xs"
          onClick={() => void query.refetch()}
        >
          <RefreshCw />
          {t("common:states.error.tryAgain")}
        </Button>
      </div>
    );
  }
  const tiles = plantTiles(workspaceId, query.data, t);
  if (tiles.length === 0) {
    return withMyWork ? (
      <div className="space-y-3" data-plant-state="empty">
        {empty}
        <div className={GRID}>
          <MyWorkTile workspaceId={workspaceId} />
        </div>
      </div>
    ) : (
      empty
    );
  }
  return (
    <div className={GRID} data-plant-state="ready">
      {tiles.map((tile) => (
        <PlantTile key={tile.testId} {...tile} />
      ))}
      {withMyWork && <MyWorkTile workspaceId={workspaceId} />}
    </div>
  );
}

/** True when the summary has at least one tile for this person. */
export function hasPlantTiles(summary: PlantSummary | undefined): boolean {
  return Boolean(
    summary &&
      (summary.workOrders ||
        summary.machinesDown ||
        summary.stockBelow ||
        summary.openNcrs ||
        summary.salesToShip ||
        summary.deliveriesDue),
  );
}

export default PlantDashboard;

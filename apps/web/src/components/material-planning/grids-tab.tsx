import { Grid3x3 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  ListToolbar,
  LoadError,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { SiteFilter, useSearchText } from "@/components/scheduling/schedule-ui";
import { Sheet, SheetContent, SheetPanel } from "@/components/ui/sheet";
import { SheetHeaderBar } from "@/components/ui/sheet-header-bar";
import { Skeleton } from "@/components/ui/skeleton";
import { Toggle } from "@/components/ui/toggle";
import type { PlanningGridRow } from "@/fetchers/planning/planning";
import {
  usePlanningCell,
  usePlanningGrid,
} from "@/hooks/queries/planning/use-planning";
import { cn } from "@/lib/cn";
import type { ModuleTabProps } from "@/lib/module-search";
import { LastRunLine, RunPlanningAction } from "./planning-ui";
import { useDay, usePlanningWords, useQuantity } from "./planning-words";

const WEEKS = ["8", "12", "26"] as const;

/** Below zero is short; below safety stock is a warning. */
export function cellTone(
  projected: string,
  safetyStock: string,
): "short" | "low" | "ok" {
  const value = Number(projected);
  if (value < -1e-9) return "short";
  if (value < Number(safetyStock) - 1e-9) return "low";
  return "ok";
}

/** The production and purchasing grids, week by week per item. */
export function GridsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const [q, setQ] = useSearchText(search.q, (value) =>
    onSearchChange({ q: value }),
  );
  const kind = search.kind === "buy" ? "buy" : "make";
  const weeks = WEEKS.find((one) => one === search.view) ?? "12";
  const attention = search.sort === "attention";
  const grid = usePlanningGrid(workspaceId, {
    kind,
    siteId: search.siteId,
    weeks,
    q: search.q,
    attention: attention ? "true" : undefined,
  });
  const [cell, setCell] = useState<{
    row: PlanningGridRow;
    week: string;
  } | null>(null);
  const day = useDay();
  const quantity = useQuantity();

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <RunPlanningAction workspaceId={workspaceId} />
      <ListToolbar>
        <ToolbarSearch
          value={q}
          onChange={setQ}
          label={t("planning:worklist.search")}
        />
        <OptionSelect
          size="sm"
          label={t("planning:grids.kind")}
          value={kind}
          onChange={(next) =>
            onSearchChange({ kind: next === "buy" ? "buy" : "" })
          }
          options={[
            { value: "make", label: t("planning:grids.production") },
            { value: "buy", label: t("planning:grids.purchasing") },
          ]}
        />
        <OptionSelect
          size="sm"
          label={t("planning:grids.weeks")}
          value={weeks}
          onChange={(next) =>
            onSearchChange({ view: next === "12" ? "" : (next ?? "") })
          }
          options={WEEKS.map((value) => ({
            value,
            label: t("planning:grids.weeksCount", { count: Number(value) }),
          }))}
        />
        <SiteFilter
          workspaceId={workspaceId}
          value={search.siteId}
          onChange={(siteId) => onSearchChange({ siteId })}
        />
        <Toggle
          size="sm"
          pressed={attention}
          onPressedChange={(next) =>
            onSearchChange({ sort: next ? "attention" : "" })
          }
          className="h-7.5 px-2 text-xs"
        >
          {t("planning:grids.attention")}
        </Toggle>
      </ListToolbar>
      <LastRunLine workspaceId={workspaceId} />
      {grid.isPending ? (
        <RowsSkeleton />
      ) : grid.isError ? (
        <LoadError onRetry={() => void grid.refetch()} />
      ) : grid.data.rows.length === 0 ? (
        <EmptyState
          icon={<Grid3x3 aria-hidden />}
          title={t("planning:grids.emptyTitle")}
          description={t("planning:grids.emptyDescription")}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <p className="sticky left-0 w-fit max-w-full px-3 pt-2 text-muted-foreground text-xs sm:px-4">
            {t("planning:grids.legend")}
          </p>
          <table className="w-max min-w-full border-separate border-spacing-0 text-xs">
            <caption className="sr-only">
              {kind === "make"
                ? t("planning:grids.production")
                : t("planning:grids.purchasing")}
            </caption>
            <thead className="sticky top-0 z-20 bg-background">
              <tr>
                <th
                  scope="col"
                  className="sticky left-0 z-30 min-w-44 max-w-56 border-border/60 border-b bg-background px-3 py-2 text-left font-medium sm:px-4"
                >
                  {t("planning:grids.item")}
                </th>
                {grid.data.weeks.map((week) => (
                  <th
                    key={week.week}
                    scope="col"
                    className="min-w-20 border-border/60 border-b px-2 py-2 text-right font-medium"
                  >
                    <span className="block">
                      {t("planning:grids.week", { number: week.number })}
                    </span>
                    <span className="block font-normal text-muted-foreground">
                      {day(week.week)}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.data.rows.map((row) => (
                <tr key={`${row.item.id}|${row.site.id}`} className="group">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 min-w-44 max-w-56 border-border/40 border-b bg-background px-3 py-1.5 text-left align-top font-normal sm:px-4"
                  >
                    <span className="block font-mono text-[11px] text-muted-foreground">
                      {row.item.number}
                    </span>
                    <span className="block truncate font-medium text-[13px]">
                      {row.item.name}
                    </span>
                    <span className="block text-muted-foreground">
                      {t("planning:grids.onHand", {
                        quantity: quantity(row.onHand),
                        unit: row.item.unit,
                      })}
                      {grid.data.rows.some(
                        (one) => one.site.id !== row.site.id,
                      ) && ` · ${row.site.name}`}
                    </span>
                    {row.latestOrderDate && (
                      <span className="block text-muted-foreground">
                        {kind === "make"
                          ? t("planning:worklist.startBy", {
                              day: day(row.latestOrderDate),
                            })
                          : t("planning:worklist.orderBy", {
                              day: day(row.latestOrderDate),
                            })}
                      </span>
                    )}
                  </th>
                  {row.cells.map((one) => {
                    const tone = cellTone(one.projected, row.safetyStock);
                    return (
                      <td
                        key={one.week}
                        className="border-border/40 border-b p-0 text-right align-top group-hover:bg-accent/20"
                      >
                        <button
                          type="button"
                          className="flex w-full flex-col items-end gap-0.5 px-2 py-1.5 outline-none hover:bg-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                          aria-label={t("planning:grids.cellLabel", {
                            item: row.item.number,
                            week: one.week,
                            projected: quantity(one.projected),
                          })}
                          onClick={() => setCell({ row, week: one.week })}
                        >
                          <span
                            className={cn(
                              "font-medium tabular-nums",
                              tone === "short" && "text-destructive-foreground",
                              tone === "low" && "text-warning-foreground",
                            )}
                          >
                            {quantity(one.projected)}
                          </span>
                          <CellLine label="−" value={one.demand} />
                          <CellLine label="+" value={one.supply} />
                          <CellLine label="◇" value={one.planned} />
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <CellSheet
        workspaceId={workspaceId}
        cell={cell}
        onClose={() => setCell(null)}
      />
    </div>
  );
}

function CellLine({ label, value }: { label: string; value: string }) {
  const quantity = useQuantity();
  if (Number(value) === 0) return null;
  return (
    <span className="text-[11px] text-muted-foreground tabular-nums">
      <span aria-hidden>{label} </span>
      {quantity(value)}
    </span>
  );
}

/** Where one cell's numbers come from. */
function CellSheet({
  workspaceId,
  cell,
  onClose,
}: {
  workspaceId: string;
  cell: { row: PlanningGridRow; week: string } | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const query = cell
    ? { itemId: cell.row.item.id, siteId: cell.row.site.id, week: cell.week }
    : null;
  const detail = usePlanningCell(workspaceId, query);
  const { source } = usePlanningWords();
  const quantity = useQuantity();
  const day = useDay();
  const unit = cell?.row.item.unit ?? "";
  const section = (
    title: string,
    rows: {
      key: string;
      label: string;
      day: string;
      quantity: string;
      draft?: boolean;
    }[],
  ) => (
    <section className="space-y-1.5">
      <h3 className="font-medium text-sm">{title}</h3>
      {rows.length === 0 ? (
        <p className="text-muted-foreground text-xs">
          {t("planning:grids.none")}
        </p>
      ) : (
        <ul className="divide-y divide-border/50 rounded-md border border-border/60">
          {rows.map((row) => (
            <li
              key={row.key}
              className="flex items-center gap-2 px-3 py-1.5 text-xs"
            >
              <span className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="truncate first-letter:uppercase">
                  {row.label}
                </span>
                {row.draft && (
                  <span className="shrink-0 rounded border border-border/70 px-1 text-[10px] text-muted-foreground uppercase">
                    {t("planning:grids.draft")}
                  </span>
                )}
              </span>
              <span className="text-muted-foreground">{day(row.day)}</span>
              <span className="w-20 text-right tabular-nums">
                {quantity(row.quantity)} {unit}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <Sheet
      open={cell !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent side="right">
        <SheetHeaderBar
          title={cell ? `${cell.row.item.number} · ${cell.row.item.name}` : ""}
          description={
            detail.data
              ? t("planning:grids.week", { number: detail.data.number })
              : undefined
          }
        />
        <SheetPanel className="space-y-5 pb-6">
          {detail.isError ? (
            <LoadError onRetry={() => void detail.refetch()} />
          ) : !detail.data ? (
            <div className="space-y-3" aria-busy="true">
              <Skeleton className="h-4 w-40" />
              <Skeleton className="h-24 w-full" />
            </div>
          ) : (
            <>
              {detail.data.projected !== null && (
                <p className="text-sm">
                  {t("planning:grids.projectedEnd", {
                    quantity: quantity(detail.data.projected),
                    unit,
                  })}
                </p>
              )}
              {section(
                t("planning:grids.needed"),
                detail.data.demand.map((row, index) => ({
                  key: `d${index}`,
                  label: source(row.type, row.label),
                  day: row.day,
                  quantity: row.quantity,
                })),
              )}
              {section(
                t("planning:grids.coming"),
                detail.data.supply.map((row, index) => ({
                  key: `s${index}`,
                  label: source(row.type, row.label),
                  day: row.day,
                  quantity: row.quantity,
                  draft: row.draft === true,
                })),
              )}
              {section(
                t("planning:grids.plannedOrders"),
                detail.data.planned.map((row, index) => ({
                  key: `p${index}`,
                  label:
                    row.kind === "make"
                      ? t("planning:planned.make")
                      : t("planning:planned.buy"),
                  day: row.dueDate,
                  quantity: row.quantity,
                })),
              )}
            </>
          )}
        </SheetPanel>
      </SheetContent>
    </Sheet>
  );
}

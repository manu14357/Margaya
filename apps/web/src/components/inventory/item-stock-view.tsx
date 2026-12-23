import { Link } from "@tanstack/react-router";
import { ArrowLeftRight, Pencil, Plus, SlidersHorizontal } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ListRows,
  LoadError,
  MetaLine,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "@/components/ui/menu";
import type { ItemStock, ItemStockSite } from "@/fetchers/inventory/stock";
import {
  useItemStock,
  useMovements,
} from "@/hooks/queries/inventory/use-stock";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { ItemLotsSection } from "../lots/item-lots-section";
import {
  ItemPlanningDialog,
  type PlanningTarget,
} from "./item-planning-dialog";
import { ItemSupplySection } from "./item-supply";
import { MovementRow } from "./movement-list";
import { useFormatQuantity } from "./quantity";
import { AdjustStockDialog, MoveStockDialog } from "./stock-dialogs";

const LINK =
  "rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const RECENT = 10;

/**
 * "Stock" on the item page: how much there is and where, when it is ordered
 * again, and the latest movements. The page shows it only while the
 * Inventory app is on and for people who may read stock.
 */
export function ItemStockView({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t } = useTranslation();
  const stock = useItemStock(workspaceId, itemId);
  if (stock.isPending) return <RowsSkeleton rows={3} />;
  if (!stock.data) {
    return <LoadError onRetry={() => void stock.refetch()} />;
  }
  if (!stock.data.item.stocked && stock.data.sites.length === 0) {
    return <SectionEmpty>{t("inventory:stock.item.notStocked")}</SectionEmpty>;
  }
  return <StockOfItem workspaceId={workspaceId} stock={stock.data} />;
}

function StockOfItem({
  workspaceId,
  stock,
}: {
  workspaceId: string;
  stock: ItemStock;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const headingId = useId();
  const { canMoveStock, canAdjustStock } = useWorkspacePermission();
  const mayAdjust = canAdjustStock() && stock.item.stocked;
  const mayMove = canMoveStock() && stock.item.stocked;
  const [dialog, setDialog] = useState<"move" | "adjust" | null>(null);
  const [planning, setPlanning] = useState<PlanningTarget | null>(null);
  const [planOpen, setPlanOpen] = useState(false);
  const sites = useSites(workspaceId);
  const otherSites = (sites.data ?? []).filter(
    (site) =>
      !site.archivedAt && !stock.sites.some((row) => row.site.id === site.id),
  );
  const unit = stock.item.unitCode;
  const plan = (target: PlanningTarget) => {
    setPlanning(target);
    setPlanOpen(true);
  };

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <RecordSection
        id={headingId}
        title={t("inventory:stock.item.title")}
        actions={
          <>
            {mayMove && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => setDialog("move")}
              >
                <ArrowLeftRight aria-hidden />
                {t("inventory:documents.move.title")}
              </Button>
            )}
            {mayAdjust && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => setDialog("adjust")}
              >
                <SlidersHorizontal aria-hidden />
                {t("inventory:documents.adjust.title")}
              </Button>
            )}
          </>
        }
      >
        <dl className="flex flex-wrap gap-x-8 gap-y-2 rounded-md border bg-card px-3 py-2.5">
          <Figure
            label={t("inventory:stock.onHand")}
            value={format(stock.onHand, unit)}
          />
          <Figure
            label={t("inventory:stock.available")}
            value={format(stock.available, unit)}
          />
          {Number(stock.expired) > 0 && (
            <Figure
              label={t("inventory:stock.expired")}
              value={format(stock.expired, unit)}
            />
          )}
        </dl>
      </RecordSection>

      {stock.item.stocked && (
        <ItemSupplySection
          workspaceId={workspaceId}
          itemId={stock.item.id}
          unit={unit}
        />
      )}

      {stock.sites.map((row) => (
        <SiteStock
          key={row.site.id}
          workspaceId={workspaceId}
          row={row}
          unit={unit}
          onPlan={
            mayAdjust && !row.site.archived
              ? () => plan({ site: row.site, settings: row.settings })
              : undefined
          }
        />
      ))}
      {stock.moreBins && (
        <p className="text-muted-foreground text-sm">
          {t("inventory:stock.item.moreBins")}
        </p>
      )}
      {stock.sites.length === 0 && (
        <SectionEmpty>{t("inventory:stock.item.empty")}</SectionEmpty>
      )}
      {mayAdjust && otherSites.length > 0 && (
        <Menu>
          <MenuTrigger
            render={
              <Button size="xs" variant="outline" className="self-start" />
            }
          >
            <Plus aria-hidden />
            {t("inventory:stock.item.planOther")}
          </MenuTrigger>
          <MenuPopup align="start" className="max-h-80 min-w-44">
            {otherSites.map((site) => (
              <MenuItem
                key={site.id}
                onClick={() => plan({ site, settings: null })}
              >
                {site.name}
              </MenuItem>
            ))}
          </MenuPopup>
        </Menu>
      )}

      <ItemLotsSection
        workspaceId={workspaceId}
        itemId={stock.item.id}
        tracking={stock.item.tracking}
      />
      <RecentMovements workspaceId={workspaceId} itemId={stock.item.id} />

      <MoveStockDialog
        workspaceId={workspaceId}
        open={dialog === "move"}
        onOpenChange={(open) => setDialog(open ? "move" : null)}
        defaults={{ itemId: stock.item.id }}
      />
      <AdjustStockDialog
        workspaceId={workspaceId}
        open={dialog === "adjust"}
        onOpenChange={(open) => setDialog(open ? "adjust" : null)}
        defaults={{ itemId: stock.item.id }}
      />
      {planning && (
        <ItemPlanningDialog
          workspaceId={workspaceId}
          item={stock.item}
          target={planning}
          open={planOpen}
          onOpenChange={setPlanOpen}
        />
      )}
    </div>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-lg tabular-nums">{value}</dd>
    </div>
  );
}

function SiteStock({
  workspaceId,
  row,
  unit,
  onPlan,
}: {
  workspaceId: string;
  row: ItemStockSite;
  unit: string;
  onPlan?: () => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const id = useId();
  return (
    <RecordSection
      id={id}
      title={
        <span className="flex flex-wrap items-center gap-2">
          {row.site.name}
          <span className="font-normal text-muted-foreground tabular-nums">
            {format(row.onHand, unit)}
          </span>
          {row.settings?.belowMinimumSince && (
            <Badge variant="warning">{t("inventory:stock.below")}</Badge>
          )}
          {row.site.archived && (
            <Badge variant="outline">
              {t("inventory:stock.item.archived")}
            </Badge>
          )}
        </span>
      }
      actions={
        onPlan && (
          <Button size="xs" variant="ghost" onClick={onPlan}>
            <Pencil aria-hidden />
            {row.settings
              ? t("inventory:stock.planning.edit")
              : t("inventory:stock.planning.add")}
          </Button>
        )
      }
    >
      {row.bins.length > 0 ? (
        <SectionList>
          {row.bins.map(({ bin, onHand, expired }) => (
            <li
              key={bin?.id ?? "none"}
              className="flex min-h-10 items-center gap-2 px-3 py-1.5 text-sm pointer-coarse:min-h-11"
            >
              <span className="min-w-0 flex-1">
                {bin ? (
                  <>
                    <Link
                      to="/dashboard/workspace/$workspaceId/inventory/locations/$binId"
                      params={{ workspaceId, binId: bin.id }}
                      className={cn("font-medium", LINK)}
                      title={bin.name}
                    >
                      {bin.code}
                    </Link>
                    {bin.path && (
                      <span className="ms-2 text-muted-foreground text-xs">
                        {bin.path}
                      </span>
                    )}
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    {t("inventory:stock.item.noBin")}
                  </span>
                )}
              </span>
              {bin && !bin.nettable && (
                <Badge variant="outline">
                  {t("inventory:locations.notAvailable")}
                </Badge>
              )}
              {Number(expired) > 0 && (
                <Badge variant="warning">
                  {t("inventory:stock.expiredIn", {
                    quantity: format(expired, unit),
                  })}
                </Badge>
              )}
              <span className="shrink-0 tabular-nums">
                {format(onHand, unit)}
              </span>
            </li>
          ))}
        </SectionList>
      ) : (
        <SectionEmpty>{t("inventory:stock.item.noStockHere")}</SectionEmpty>
      )}
      {row.settings && (
        <PlanningLine
          workspaceId={workspaceId}
          settings={row.settings}
          unit={unit}
        />
      )}
    </RecordSection>
  );
}

/** The planning numbers of a site in one muted line, and its open task. */
function PlanningLine({
  workspaceId,
  settings,
  unit,
}: {
  workspaceId: string;
  settings: NonNullable<ItemStockSite["settings"]>;
  unit: string;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const task = settings.reorderTask;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-0.5">
      <MetaLine
        parts={[
          settings.minQuantity !== null &&
            t("inventory:stock.planning.min", {
              quantity: format(settings.minQuantity, unit),
            }),
          settings.maxQuantity !== null &&
            t("inventory:stock.planning.max", {
              quantity: format(settings.maxQuantity, unit),
            }),
          settings.reorderQuantity !== null &&
            t("inventory:stock.planning.lot", {
              quantity: format(settings.reorderQuantity, unit),
            }),
          settings.leadTimeDays !== null &&
            t("inventory:stock.planning.lead", {
              count: settings.leadTimeDays,
            }),
          settings.defaultBin &&
            t("inventory:stock.planning.bin", {
              bin: settings.defaultBin.code,
            }),
          settings.inspectOnReceipt && t("inventory:stock.planning.inspects"),
          settings.minQuantity !== null &&
            (settings.reorderProject
              ? t("inventory:stock.planning.project", {
                  project: settings.reorderProject.name,
                })
              : settings.hiddenReorderProject
                ? t("inventory:stock.planning.projectHidden")
                : t("inventory:stock.planning.noProject")),
        ]}
      />
      {task && (
        <Link
          to="/dashboard/workspace/$workspaceId/project/$projectId/task/$taskId"
          params={{
            workspaceId,
            projectId: task.projectId,
            taskId: task.id,
          }}
          className={cn("text-xs", LINK)}
        >
          {t("inventory:stock.planning.task", {
            key: task.key,
            title: task.title,
          })}
        </Link>
      )}
    </div>
  );
}

function RecentMovements({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t } = useTranslation();
  const id = useId();
  const movements = useMovements(workspaceId, { itemId });
  const rows = movements.data?.pages[0]?.movements ?? [];
  return (
    <RecordSection
      id={id}
      title={t("inventory:stock.item.movements")}
      actions={
        rows.length > 0 && (
          <Button
            size="xs"
            variant="ghost"
            render={
              <Link
                to="/dashboard/workspace/$workspaceId/inventory"
                params={{ workspaceId }}
                search={{ tab: "movements", itemId }}
              />
            }
          >
            {t("inventory:stock.item.allMovements")}
          </Button>
        )
      }
    >
      {movements.isPending ? (
        <RowsSkeleton rows={3} />
      ) : movements.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void movements.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>{t("inventory:movements.emptyDescription")}</SectionEmpty>
      ) : (
        <div className="overflow-hidden rounded-md border bg-card [&>ul]:border-b-0">
          <ListRows label={t("inventory:stock.item.movements")}>
            {rows.slice(0, RECENT).map((movement) => (
              <MovementRow
                key={movement.id}
                workspaceId={workspaceId}
                movement={movement}
                hideItem
              />
            ))}
          </ListRows>
        </div>
      )}
    </RecordSection>
  );
}

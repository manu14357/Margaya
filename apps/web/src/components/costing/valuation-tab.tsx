import { Download, Warehouse } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { SiteFilter } from "@/components/inventory/list-parts";
import { StockItemPicker } from "@/components/inventory/pickers";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  FILTER_DATE,
  FILTER_SELECT,
  ListToolbar,
} from "@/components/maintenance/maintenance-common";
import { formatAmount } from "@/components/purchasing/price";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  StockValuation,
  StockValuationRow,
} from "@/fetchers/finance/valuation";
import { useStockValuation } from "@/hooks/queries/finance/use-valuation";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { csvCell } from "@/lib/analytics/csv";
import { downloadCsv } from "@/lib/analytics/export";
import { cn } from "@/lib/cn";
import { todayIso } from "@/lib/costing/money";
import { HttpError } from "@/lib/http-error";
import {
  CostingEmpty,
  CostingLoadError,
  CostingRowsSkeleton,
} from "./costing-states";
import { useCostDate } from "./use-cost-date";

const GRID =
  "@3xl/valuation:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_repeat(3,minmax(0,1fr))]";

/** Decimal text as a CSV field: quoted, never turned into a formula. */
const numberCell = (value: string | null) => `"${value ?? ""}"`;

function valuationCsv(report: StockValuation, headers: string[]) {
  const lines = [headers.map(csvCell).join(",")];
  for (const row of report.rows) {
    lines.push(
      [
        csvCell(row.itemNumber),
        csvCell(row.itemRevision),
        csvCell(row.itemName),
        csvCell(row.siteCode),
        numberCell(row.onHand),
        numberCell(row.unitCost),
        numberCell(row.value),
      ].join(","),
    );
  }
  return `﻿${lines.join("\r\n")}\r\n`;
}

/**
 * Costing → Valuation: what stock was worth on a day, by item and site,
 * under the costing method. Read only; filters narrow it, the CSV is the
 * rows on screen.
 */
export function ValuationTab({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const { fullDay } = useCostDate();
  const dateId = useId();
  const apps = useWorkspaceApps(workspaceId);
  const [date, setDate] = useState("");
  const [siteId, setSiteId] = useState("");
  const [itemId, setItemId] = useState<string | null>(null);
  const report = useStockValuation(workspaceId, {
    ...(date ? { date } : {}),
    ...(siteId ? { siteId } : {}),
    ...(itemId ? { itemId } : {}),
  });
  const money = (value: string, currency: string, decimals?: number) =>
    formatAmount(value, currency, i18n.language, decimals);

  if (apps.isPending) return <CostingRowsSkeleton />;
  if (!apps.isEnabled("inventory")) {
    return (
      <CostingEmpty
        icon={<Warehouse aria-hidden />}
        title={t("costing:valuation.inventoryOffTitle")}
        description={t("costing:valuation.inventoryOffDescription")}
      />
    );
  }

  const headers = [
    t("costing:valuation.csv.itemNumber"),
    t("costing:valuation.csv.revision"),
    t("costing:valuation.csv.itemName"),
    t("costing:valuation.csv.site"),
    t("costing:valuation.onHand"),
    t("costing:valuation.unitCost"),
    t("costing:valuation.value"),
  ];
  const exportCsv = (data: StockValuation) =>
    downloadCsv(
      `stock-valuation-${data.date}.csv`,
      valuationCsv(data, headers),
    );
  const filtered = Boolean(date || siteId || itemId);
  const noAccess =
    report.error instanceof HttpError && report.error.status === 403;

  return (
    <div className="@container/valuation flex flex-col">
      <ListToolbar
        trailing={
          report.data && report.data.rows.length > 0 ? (
            <Button
              variant="outline"
              size="sm"
              className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
              title={t("costing:valuation.export")}
              onClick={() => report.data && exportCsv(report.data)}
            >
              <Download aria-hidden />
              <span className="max-sm:sr-only">
                {t("costing:valuation.export")}
              </span>
            </Button>
          ) : undefined
        }
      >
        <label
          htmlFor={dateId}
          className="flex items-center gap-1.5 text-muted-foreground text-xs"
        >
          {t("costing:valuation.date")}
          <Input
            id={dateId}
            type="date"
            className={FILTER_DATE}
            max={todayIso()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </label>
        <SiteFilter
          workspaceId={workspaceId}
          value={siteId || undefined}
          onChange={setSiteId}
        />
        <StockItemPicker
          size="sm"
          className={`${FILTER_SELECT} sm:max-w-52`}
          workspaceId={workspaceId}
          label={t("costing:valuation.item")}
          noneLabel={t("costing:valuation.itemAll")}
          value={itemId}
          onChange={(next) => setItemId(next)}
        />
      </ListToolbar>
      <div className="flex flex-col gap-4 p-3 sm:p-4">
        {report.isPending ? (
          <CostingRowsSkeleton />
        ) : noAccess ? (
          <CostingEmpty
            icon={<Warehouse aria-hidden />}
            title={t("costing:valuation.noAccessTitle")}
            description={t("costing:valuation.noAccessDescription")}
          />
        ) : report.isError ? (
          <CostingLoadError onRetry={() => void report.refetch()} />
        ) : (
          <>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              <div className="rounded-lg border border-border bg-card px-3 py-2.5">
                <p className="text-muted-foreground text-xs">
                  {t("costing:valuation.total", {
                    date: fullDay(report.data.date),
                  })}
                </p>
                <p className="font-semibold text-lg tabular-nums">
                  {money(report.data.totalValue, report.data.currency)}
                </p>
              </div>
              <div className="rounded-lg border border-border bg-card px-3 py-2.5">
                <p className="text-muted-foreground text-xs">
                  {t("costing:valuation.method")}
                </p>
                <p className="font-medium text-sm">
                  {report.data.method === "fifo"
                    ? t("costing:method.fifo")
                    : t("costing:method.average")}
                </p>
              </div>
            </div>
            {report.data.missingCost > 0 && (
              <p className="text-muted-foreground text-xs">
                {t("costing:valuation.missingCost", {
                  count: report.data.missingCost,
                })}
              </p>
            )}
            {report.data.rows.length === 0 ? (
              <CostingEmpty
                icon={<Warehouse aria-hidden />}
                title={
                  filtered
                    ? t("costing:valuation.noMatchTitle")
                    : t("costing:valuation.emptyTitle")
                }
                description={
                  filtered
                    ? t("costing:valuation.noMatchDescription")
                    : t("costing:valuation.emptyDescription")
                }
              />
            ) : (
              <div className="overflow-hidden rounded-md border border-border bg-card">
                <div
                  aria-hidden
                  className={cn(
                    "hidden gap-3 border-border/60 border-b px-3 py-2 font-medium text-muted-foreground text-xs @3xl/valuation:grid",
                    GRID,
                  )}
                >
                  <span>{t("costing:valuation.item")}</span>
                  <span>{t("costing:valuation.site")}</span>
                  <span className="text-end">
                    {t("costing:valuation.onHand")}
                  </span>
                  <span className="text-end">
                    {t("costing:valuation.unitCost")}
                  </span>
                  <span className="text-end">
                    {t("costing:valuation.value")}
                  </span>
                </div>
                <ul
                  aria-label={t("costing:tabs.valuation")}
                  className="divide-y divide-border/60"
                >
                  {report.data.rows.map((row) => (
                    <ValuationRow
                      key={`${row.itemId}:${row.siteId}`}
                      row={row}
                      currency={report.data.currency}
                    />
                  ))}
                </ul>
              </div>
            )}
            {report.data.truncated && (
              <p className="text-muted-foreground text-xs">
                {t("costing:valuation.truncated")}
              </p>
            )}
          </>
        )}
      </div>
    </div>
  );
}

function ValuationRow({
  row,
  currency,
}: {
  row: StockValuationRow;
  currency: string;
}) {
  const { t, i18n } = useTranslation();
  const quantity = useFormatQuantity();
  const money = (value: string, decimals?: number) =>
    formatAmount(value, currency, i18n.language, decimals);
  const cell = (label: string, value: string, muted = false) => (
    <div className="flex items-baseline justify-between gap-3 text-sm @3xl/valuation:block @3xl/valuation:text-end">
      <span className="text-muted-foreground text-xs @3xl/valuation:sr-only">
        {label}
      </span>
      <span className={cn("tabular-nums", muted && "text-muted-foreground")}>
        {value}
      </span>
    </div>
  );
  return (
    <li
      className={cn(
        "grid gap-1 px-3 py-2.5 @3xl/valuation:items-center @3xl/valuation:gap-3",
        GRID,
      )}
    >
      <div className="min-w-0">
        <p className="break-words text-sm">
          <span className="font-mono text-xs">
            {row.itemNumber}
            {row.itemRevision ? ` ${row.itemRevision}` : ""}
          </span>
          {" · "}
          {row.itemName}
        </p>
      </div>
      <p className="truncate text-muted-foreground text-xs @3xl/valuation:text-sm">
        {row.siteName}
      </p>
      {cell(t("costing:valuation.onHand"), quantity(row.onHand))}
      {cell(
        t("costing:valuation.unitCost"),
        row.unitCost === null
          ? t("costing:valuation.noCost")
          : money(row.unitCost, 4),
        row.unitCost === null,
      )}
      {cell(
        t("costing:valuation.value"),
        row.value === null ? "—" : money(row.value),
        row.value === null,
      )}
    </li>
  );
}

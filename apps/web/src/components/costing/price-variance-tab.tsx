import { Link } from "@tanstack/react-router";
import { Scale } from "lucide-react";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { FILTER_DATE } from "@/components/maintenance/maintenance-common";
import { formatAmount } from "@/components/purchasing/price";
import { trimZeros } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type { PriceVariance } from "@/fetchers/finance/bills";
import { usePriceVariance } from "@/hooks/queries/finance/use-bills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import {
  CostingEmpty,
  CostingLoadError,
  CostingRowsSkeleton,
} from "./costing-states";

type Line = PriceVariance["lines"][number];

/**
 * Costing → Price variance: on approved supplier bills, the bill price
 * against the receipt price on the received units. Positive costs more than
 * received; stock keeps its value.
 */
export function PriceVarianceTab({ workspaceId }: { workspaceId: string }) {
  const { t, i18n } = useTranslation();
  const ids = { from: useId(), to: useId() };
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const report = usePriceVariance(workspaceId, {
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  });
  const money = (value: string, currency: string) =>
    formatAmount(value, currency, i18n.language);

  return (
    <div className="@container/ppv flex flex-col gap-4 p-3 sm:p-4">
      <p className="max-w-prose text-muted-foreground text-sm">
        {t("costing:variance.description")}
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <label
          htmlFor={ids.from}
          className="flex items-center gap-1.5 text-muted-foreground text-xs"
        >
          {t("costing:variance.from")}
          <Input
            id={ids.from}
            type="date"
            className={FILTER_DATE}
            max={to || undefined}
            value={from}
            onChange={(event) => setFrom(event.target.value)}
          />
        </label>
        <label
          htmlFor={ids.to}
          className="flex items-center gap-1.5 text-muted-foreground text-xs"
        >
          {t("costing:variance.to")}
          <Input
            id={ids.to}
            type="date"
            className={FILTER_DATE}
            min={from || undefined}
            value={to}
            onChange={(event) => setTo(event.target.value)}
          />
        </label>
      </div>
      {report.isPending ? (
        <CostingRowsSkeleton />
      ) : report.isError ? (
        <CostingLoadError onRetry={() => void report.refetch()} />
      ) : report.data.lines.length === 0 ? (
        <CostingEmpty
          icon={<Scale aria-hidden />}
          title={t("costing:variance.emptyTitle")}
          description={t("costing:variance.emptyDescription")}
        />
      ) : (
        <>
          <div className="rounded-lg border border-border bg-card px-3 py-2.5">
            <p className="text-muted-foreground text-xs">
              {t("costing:variance.total", {
                currency: report.data.companyCurrency,
              })}
            </p>
            <p className="font-semibold text-lg tabular-nums">
              {money(report.data.total, report.data.companyCurrency)}
            </p>
            <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs">
              <div className="flex gap-1">
                <dt className="text-muted-foreground">
                  {t("costing:variance.inStock")}
                </dt>
                <dd className="tabular-nums">
                  {money(report.data.totalInStock, report.data.companyCurrency)}
                </dd>
              </div>
              <div className="flex gap-1">
                <dt className="text-muted-foreground">
                  {t("costing:variance.used")}
                </dt>
                <dd className="tabular-nums">
                  {money(report.data.totalUsed, report.data.companyCurrency)}
                </dd>
              </div>
            </dl>
            <p className="mt-1 text-muted-foreground text-xs">
              {t("costing:variance.splitHint")}
            </p>
            {report.data.unconverted > 0 && (
              <p className="text-muted-foreground text-xs">
                {t("costing:variance.unconverted", {
                  count: report.data.unconverted,
                })}
              </p>
            )}
          </div>
          <div className="overflow-hidden rounded-md border border-border bg-card">
            <div
              aria-hidden
              className="hidden grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))] gap-3 border-border/60 border-b px-3 py-2 font-medium text-muted-foreground text-xs @3xl/ppv:grid"
            >
              <span>{t("costing:variance.line")}</span>
              <span className="text-end">{t("costing:variance.quantity")}</span>
              <span className="text-end">{t("costing:variance.prices")}</span>
              <span className="text-end">{t("costing:variance.variance")}</span>
              <span className="text-end">
                {t("costing:variance.inCompany", {
                  currency: report.data.companyCurrency,
                })}
              </span>
            </div>
            <ul
              aria-label={t("costing:tabs.variance")}
              className="divide-y divide-border/60"
            >
              {report.data.lines.map((line) => (
                <VarianceRow
                  key={line.lineId}
                  workspaceId={workspaceId}
                  line={line}
                  companyCurrency={report.data.companyCurrency}
                />
              ))}
            </ul>
          </div>
          {report.data.truncated && (
            <p className="text-muted-foreground text-xs">
              {t("costing:variance.truncated")}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function VarianceRow({
  workspaceId,
  line,
  companyCurrency,
}: {
  workspaceId: string;
  line: Line;
  companyCurrency: string;
}) {
  const { t, i18n } = useTranslation();
  const { canReadSupplierBills } = useWorkspacePermission();
  const money = (value: string, currency: string, decimals?: number) =>
    formatAmount(value, currency, i18n.language, decimals);
  const tone = (value: string | null) =>
    value === null
      ? "text-muted-foreground"
      : Number(value) > 0
        ? "text-warning-foreground"
        : "text-success-foreground";
  const cell = (label: string, value: string, className?: string) => (
    <div className="flex items-baseline justify-between gap-3 text-sm @3xl/ppv:block @3xl/ppv:text-end">
      <span className="text-muted-foreground text-xs @3xl/ppv:sr-only">
        {label}
      </span>
      <span className={cn("tabular-nums", className)}>{value}</span>
    </div>
  );
  return (
    <li className="grid gap-1 px-3 py-2.5 @3xl/ppv:grid-cols-[minmax(0,2fr)_repeat(4,minmax(0,1fr))] @3xl/ppv:items-center @3xl/ppv:gap-3">
      <div className="min-w-0">
        <p className="break-words text-sm">
          {line.itemNumber ? `${line.itemNumber} · ` : ""}
          {line.itemName ?? line.description}
        </p>
        <p className="text-muted-foreground text-xs">
          {canReadSupplierBills() ? (
            <Link
              to="/dashboard/workspace/$workspaceId/purchasing/bills/$billId"
              params={{ workspaceId, billId: line.billId }}
              className={`font-mono ${TEXT_LINK}`}
            >
              {line.billNumber}
            </Link>
          ) : (
            <span className="font-mono">{line.billNumber}</span>
          )}
          {" · "}
          {line.supplierName}
        </p>
      </div>
      {cell(t("costing:variance.quantity"), trimZeros(line.quantity))}
      {cell(
        t("costing:variance.prices"),
        t("costing:variance.priceAgainst", {
          bill: money(line.unitPrice, line.currency, 6),
          receipt: line.receiptPrice
            ? money(line.receiptPrice, line.currency, 6)
            : "",
        }),
      )}
      {cell(
        t("costing:variance.variance"),
        money(line.priceVariance, line.currency),
        tone(line.priceVariance),
      )}
      <div>
        {cell(
          t("costing:variance.inCompany", { currency: companyCurrency }),
          line.companyVariance === null
            ? t("costing:variance.noRate")
            : money(line.companyVariance, companyCurrency),
          tone(line.companyVariance),
        )}
        {line.inStockVariance !== null && line.usedVariance !== null && (
          <p className="text-end text-muted-foreground text-xs tabular-nums">
            {t("costing:variance.splitOf", {
              inStock: money(line.inStockVariance, companyCurrency),
              used: money(line.usedVariance, companyCurrency),
            })}
          </p>
        )}
      </div>
    </li>
  );
}

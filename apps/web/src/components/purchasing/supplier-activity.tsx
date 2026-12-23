import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import {
  ListRowLink,
  ListRows,
  LoadError,
  MetaLine,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import {
  RiskBandChip,
  useRiskLabels,
} from "@/components/quality/risks/risk-ui";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type {
  PerformanceMonths,
  SupplierPerformance,
} from "@/fetchers/purchasing/suppliers";
import { useBills } from "@/hooks/queries/finance/use-bills";
import { useOrders } from "@/hooks/queries/purchasing/use-orders";
import { useSupplierQuotes } from "@/hooks/queries/purchasing/use-rfqs";
import { useSupplierReturns } from "@/hooks/queries/purchasing/use-supplier-returns";
import { useSupplierPerformance } from "@/hooks/queries/purchasing/use-suppliers";
import { useRisks } from "@/hooks/queries/quality/use-risks";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatNumber } from "@/lib/format";
import { BillStatusBadge, billLink, owedAmount } from "./bills/bill-ui";
import { DueDay, OrderStatusBadge } from "./order-ui";
import { Money } from "./price";
import { QuoteStatusBadge, quoteLink, useDay } from "./quote-ui";
import { ReturnStatusBadge } from "./return-dialogs";
import { TEXT_LINK } from "./supplier-ui";

// The supplier page's Purchases and Performance tabs: the latest orders,
// quotes, returns and bills of the supplier, and how it did. Each section
// shows only for people with its right; the API withholds the rest anyway.

const SHOWN = 5;

/** "See all 12" to the Purchasing list, filtered by the supplier. */
function SeeAll({
  workspaceId,
  supplierId,
  tab,
  count,
}: {
  workspaceId: string;
  supplierId: string;
  tab: "orders" | "quotes" | "returns" | "bills";
  count?: number;
}) {
  const { t } = useTranslation();
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/purchasing"
      params={{ workspaceId }}
      search={{
        tab,
        supplierId,
        ...(tab === "quotes" ? { kind: "quotes" } : {}),
      }}
      className={`text-muted-foreground text-xs ${TEXT_LINK}`}
    >
      {count === undefined
        ? t("purchasing:suppliers.activity.seeAll")
        : t("purchasing:suppliers.activity.seeAllCount", { count })}
    </Link>
  );
}

function SectionBody({
  pending,
  error,
  onRetry,
  empty,
  emptyText,
  children,
}: {
  pending: boolean;
  error: boolean;
  onRetry: () => void;
  empty: boolean;
  emptyText: string;
  children: ReactNode;
}) {
  if (pending) return <RowsSkeleton rows={2} />;
  if (error) return <LoadError onRetry={onRetry} />;
  if (empty) return <SectionEmpty>{emptyText}</SectionEmpty>;
  return <>{children}</>;
}

function OrdersSection({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const orders = useOrders(workspaceId, {
    supplierId,
    sort: "-created",
    limit: String(SHOWN),
  });
  const rows = orders.data?.orders ?? [];
  const id = `supplier-orders-${supplierId}`;
  return (
    <RecordSection
      id={id}
      title={t("purchasing:tabs.orders")}
      actions={
        rows.length > 0 && (
          <SeeAll
            workspaceId={workspaceId}
            supplierId={supplierId}
            tab="orders"
            count={orders.data?.total}
          />
        )
      }
    >
      <SectionBody
        pending={orders.isPending}
        error={orders.isError}
        onRetry={() => void orders.refetch()}
        empty={rows.length === 0}
        emptyText={t("purchasing:suppliers.activity.noOrders")}
      >
        <ListRows label={t("purchasing:tabs.orders")}>
          {rows.map((order) => (
            <li key={order.id}>
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
                    params={{ workspaceId, orderId: order.id }}
                  />
                }
                number={order.number}
                title={day(order.orderDate ?? order.createdAt.slice(0, 10))}
                muted={
                  order.status === "cancelled" || order.status === "closed"
                }
                meta={
                  <>
                    <OrderStatusBadge order={order} />
                    <MetaLine
                      parts={[
                        <DueDay
                          key="due"
                          dueDate={order.dueDate}
                          late={order.late}
                        />,
                        <Money
                          key="total"
                          value={order.total}
                          currency={order.currency}
                        />,
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ListRows>
      </SectionBody>
    </RecordSection>
  );
}

function QuotesSection({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const quotes = useSupplierQuotes(workspaceId, { supplierId });
  const rows = (quotes.data?.quotes ?? []).slice(0, SHOWN);
  return (
    <RecordSection
      id={`supplier-quotes-${supplierId}`}
      title={t("purchasing:suppliers.activity.quotes")}
      actions={
        rows.length > 0 && (
          <SeeAll
            workspaceId={workspaceId}
            supplierId={supplierId}
            tab="quotes"
            count={quotes.data?.total}
          />
        )
      }
    >
      <SectionBody
        pending={quotes.isPending}
        error={quotes.isError}
        onRetry={() => void quotes.refetch()}
        empty={rows.length === 0}
        emptyText={t("purchasing:suppliers.activity.noQuotes")}
      >
        <ListRows label={t("purchasing:suppliers.activity.quotes")}>
          {rows.map((quote) => (
            <li key={quote.id}>
              <ListRowLink
                link={quoteLink(workspaceId, quote.id)}
                number={quote.number}
                title={
                  quote.rfq
                    ? `${quote.rfq.number} ${quote.rfq.title}`
                    : (quote.supplierReference ??
                      t("purchasing:suppliers.activity.ownQuote"))
                }
                muted={
                  quote.status === "cancelled" || quote.status === "declined"
                }
                meta={
                  <>
                    <QuoteStatusBadge status={quote.status} />
                    <MetaLine
                      parts={[
                        quote.validUntil &&
                          t("purchasing:suppliers.activity.validUntil", {
                            date: day(quote.validUntil),
                          }),
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ListRows>
      </SectionBody>
    </RecordSection>
  );
}

function ReturnsSection({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { t } = useTranslation();
  const returns = useSupplierReturns(workspaceId, { supplierId });
  const all = returns.data?.pages.flatMap((page) => page.returns) ?? [];
  const rows = all.slice(0, SHOWN);
  return (
    <RecordSection
      id={`supplier-returns-${supplierId}`}
      title={t("purchasing:tabs.returns")}
      actions={
        rows.length > 0 && (
          <SeeAll
            workspaceId={workspaceId}
            supplierId={supplierId}
            tab="returns"
            count={returns.data?.pages.at(-1)?.hasMore ? undefined : all.length}
          />
        )
      }
    >
      <SectionBody
        pending={returns.isPending}
        error={returns.isError}
        onRetry={() => void returns.refetch()}
        empty={rows.length === 0}
        emptyText={t("purchasing:suppliers.activity.noReturns")}
      >
        <ListRows label={t("purchasing:tabs.returns")}>
          {rows.map((row) => (
            <li key={row.id}>
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/purchasing/returns/$returnId"
                    params={{ workspaceId, returnId: row.id }}
                  />
                }
                number={row.number}
                title={
                  row.reason ??
                  row.purchaseOrderNumber ??
                  t("purchasing:returns.lineCount", { count: row.lineCount })
                }
                muted={row.status === "cancelled"}
                meta={
                  <>
                    <ReturnStatusBadge status={row.status} />
                    <MetaLine
                      parts={[
                        row.purchaseOrderNumber,
                        t("purchasing:returns.lineCount", {
                          count: row.lineCount,
                        }),
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ListRows>
      </SectionBody>
    </RecordSection>
  );
}

function BillsSection({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const bills = useBills(workspaceId, { supplierId });
  const rows = (bills.data?.bills ?? []).slice(0, SHOWN);
  return (
    <RecordSection
      id={`supplier-bills-${supplierId}`}
      title={t("purchasing:tabs.bills")}
      actions={
        rows.length > 0 && (
          <SeeAll
            workspaceId={workspaceId}
            supplierId={supplierId}
            tab="bills"
          />
        )
      }
    >
      <SectionBody
        pending={bills.isPending}
        error={bills.isError}
        onRetry={() => void bills.refetch()}
        empty={rows.length === 0}
        emptyText={t("purchasing:suppliers.activity.noBills")}
      >
        <ListRows label={t("purchasing:tabs.bills")}>
          {rows.map((bill) => (
            <li key={bill.id}>
              <ListRowLink
                link={billLink(workspaceId, bill.id)}
                number={bill.number}
                title={bill.supplierReference ?? day(bill.billDate)}
                muted={bill.status === "void"}
                meta={
                  <>
                    <BillStatusBadge bill={bill} />
                    <MetaLine
                      parts={[
                        day(bill.billDate),
                        <Money
                          key="total"
                          value={owedAmount(bill.kind, bill.total)}
                          currency={bill.currency}
                        />,
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ListRows>
      </SectionBody>
    </RecordSection>
  );
}

/** Purchases tab: the supplier's latest orders, quotes, returns and bills. */
export function SupplierPurchases({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { canReadPurchaseOrders, canReadRfqs, canReadSupplierBills } =
    useWorkspacePermission();
  return (
    <div className="flex min-w-0 flex-col gap-8">
      {canReadPurchaseOrders() && (
        <OrdersSection workspaceId={workspaceId} supplierId={supplierId} />
      )}
      {canReadRfqs() && (
        <QuotesSection workspaceId={workspaceId} supplierId={supplierId} />
      )}
      {canReadPurchaseOrders() && (
        <ReturnsSection workspaceId={workspaceId} supplierId={supplierId} />
      )}
      {canReadSupplierBills() && (
        <BillsSection workspaceId={workspaceId} supplierId={supplierId} />
      )}
    </div>
  );
}

const percent = (rate: number | null) =>
  rate === null
    ? "–"
    : formatNumber(rate, { style: "percent", maximumFractionDigits: 1 });

function Fact({
  label,
  value,
  detail,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border bg-card px-3 py-2">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-semibold text-base tabular-nums">{value}</dd>
      {detail && (
        <dd className="text-muted-foreground text-xs tabular-nums">{detail}</dd>
      )}
    </div>
  );
}

/** The facts of the scorecard the caller may see, as tiles. */
export function PerformanceFacts({ data }: { data: SupplierPerformance }) {
  const { t, i18n } = useTranslation();
  const { delivery, quality, prices } = data;
  const varianceRate = (rate: number | null) =>
    rate === null
      ? "–"
      : `${rate > 0 ? "+" : ""}${formatNumber(
          rate,
          { style: "percent", maximumFractionDigits: 1 },
          i18n.language,
        )}`;
  return (
    <dl className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-4">
      {quality && (
        <Fact
          label={t("quality:scorecard.score")}
          value={quality.score === null ? "–" : Math.round(quality.score)}
        />
      )}
      {delivery && (
        <>
          <Fact
            label={t("quality:scorecard.onTime")}
            value={percent(delivery.onTimeRate)}
            detail={
              delivery.dueLines > 0 &&
              t("quality:scorecard.ofLines", {
                onTime: delivery.onTimeLines,
                total: delivery.dueLines,
              })
            }
          />
          <Fact
            label={t("quality:scorecard.rejected")}
            value={percent(delivery.rejectRate)}
            detail={
              delivery.inspectedQuantity > 0 &&
              t("quality:scorecard.ofInspected", {
                rejected: formatNumber(delivery.rejectedQuantity),
                inspected: formatNumber(delivery.inspectedQuantity),
              })
            }
          />
        </>
      )}
      {quality && (
        <>
          <Fact
            label={t("quality:scorecard.answered")}
            value={percent(quality.responseRate)}
            detail={
              quality.scarsSent > 0 &&
              t("quality:scorecard.ofRequests", {
                onTime: quality.scarsAnsweredOnTime,
                total: quality.scarsSent,
              })
            }
          />
          <Fact
            label={t("quality:scorecard.ncrs")}
            value={formatNumber(quality.ncrs)}
            detail={
              quality.lotsAccepted + quality.lotsRejected > 0 &&
              t("purchasing:suppliers.performance.lots", {
                accepted: quality.lotsAccepted,
                rejected: quality.lotsRejected,
              })
            }
          />
        </>
      )}
      {prices && (
        <Fact
          label={t("purchasing:suppliers.performance.priceVariance")}
          value={
            <span
              className={
                Number(prices.variance) > 0
                  ? "text-destructive-foreground"
                  : undefined
              }
            >
              {Number(prices.variance) > 0 && "+"}
              <Money value={prices.variance} currency={prices.currency} />
            </span>
          }
          detail={
            prices.billedLines > 0
              ? t("purchasing:suppliers.performance.varianceDetail", {
                  rate: varianceRate(prices.varianceRate),
                  lines: prices.varianceLines,
                  total: prices.billedLines,
                })
              : t("purchasing:suppliers.performance.noBills")
          }
        />
      )}
    </dl>
  );
}

function PerformanceSection({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const [months, setMonths] = useState<PerformanceMonths>("12");
  const performance = useSupplierPerformance(workspaceId, supplierId, months);
  const data = performance.data;
  const nothing = data && !data.delivery && !data.quality && !data.prices;
  return (
    <RecordSection
      id={`supplier-performance-${supplierId}`}
      title={t("purchasing:suppliers.performance.title")}
      actions={
        <ToggleGroup
          variant="outline"
          size="sm"
          aria-label={t("purchasing:suppliers.performance.window")}
          value={[months]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "3" || value === "6" || value === "12") {
              setMonths(value);
            }
          }}
        >
          {(["3", "6", "12"] as const).map((value) => (
            <ToggleGroupItem key={value} value={value}>
              {t("purchasing:suppliers.performance.months", {
                count: Number(value),
              })}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
    >
      {performance.isPending ? (
        <RowsSkeleton rows={2} />
      ) : performance.isError || !data ? (
        <LoadError onRetry={() => void performance.refetch()} />
      ) : nothing ? (
        <SectionEmpty>
          {t("purchasing:suppliers.performance.noAccess")}
        </SectionEmpty>
      ) : (
        <div className="flex flex-col gap-2">
          <p className="text-muted-foreground text-xs">
            {t("purchasing:suppliers.performance.since", {
              date: day(data.start),
            })}
          </p>
          <PerformanceFacts data={data} />
        </div>
      )}
    </RecordSection>
  );
}

function RisksSection({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const labels = useRiskLabels();
  const risks = useRisks(workspaceId, { supplierId, status: "active" });
  const rows = risks.data?.risks ?? [];
  return (
    <RecordSection
      id={`supplier-risks-${supplierId}`}
      title={t("purchasing:suppliers.performance.risks")}
    >
      <SectionBody
        pending={risks.isPending}
        error={risks.isError}
        onRetry={() => void risks.refetch()}
        empty={rows.length === 0}
        emptyText={t("purchasing:suppliers.performance.noRisks")}
      >
        <ListRows label={t("purchasing:suppliers.performance.risks")}>
          {rows.map((risk) => (
            <li key={risk.id}>
              <ListRowLink
                link={
                  <Link
                    to="/dashboard/workspace/$workspaceId/quality/risks/$riskId"
                    params={{ workspaceId, riskId: risk.id }}
                  />
                }
                number={risk.number}
                title={risk.title}
                meta={
                  <>
                    <RiskBandChip
                      band={risk.band}
                      score={risk.score}
                      kind={risk.kind}
                    />
                    <MetaLine
                      parts={[
                        labels.status[risk.status],
                        risk.owner?.name,
                        risk.reviewDate &&
                          (risk.overdue
                            ? t("purchasing:suppliers.performance.reviewLate", {
                                date: day(risk.reviewDate),
                              })
                            : t("purchasing:suppliers.performance.review", {
                                date: day(risk.reviewDate),
                              })),
                      ]}
                    />
                  </>
                }
              />
            </li>
          ))}
        </ListRows>
      </SectionBody>
    </RecordSection>
  );
}

/** Performance tab: the scorecard with the price variance, and the risks. */
export function SupplierPerformanceView({
  workspaceId,
  supplierId,
}: {
  workspaceId: string;
  supplierId: string;
}) {
  const { canReadRisks } = useWorkspacePermission();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PerformanceSection workspaceId={workspaceId} supplierId={supplierId} />
      {canReadRisks() && isEnabled("quality") && (
        <RisksSection workspaceId={workspaceId} supplierId={supplierId} />
      )}
    </div>
  );
}

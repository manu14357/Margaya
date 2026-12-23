import { Link } from "@tanstack/react-router";
import { Scale } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import {
  EmptyState,
  FILTER_SELECT,
  ListToolbar,
  LoadError,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import type { TieOut, TieOutRow } from "@/fetchers/finance/bills";
import { useBillTieOut } from "@/hooks/queries/finance/use-bills";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { Money } from "../price";
import { trimZeros } from "../quote-ui";
import { SupplierPicker } from "../supplier-picker";
import { TEXT_LINK } from "../supplier-ui";

/**
 * Receipts against bills, per order line: received and not billed (open
 * receipts), billed and not received (bills ahead), at the receipt price.
 * Per currency: received − billed = open receipts − bills ahead.
 */
export function BillTieOut({
  workspaceId,
  supplierId,
  onSupplierChange,
}: {
  workspaceId: string;
  supplierId?: string;
  onSupplierChange: (supplierId: string | null) => void;
}) {
  const { t } = useTranslation();
  const { canReadSuppliers } = useWorkspacePermission();
  const report = useBillTieOut(workspaceId, supplierId);
  return (
    <>
      {canReadSuppliers() && (
        <ListToolbar>
          <SupplierPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("purchasing:bills.fields.supplier")}
            noneLabel={t("purchasing:bills.list.anySupplier")}
            value={supplierId ?? null}
            onChange={onSupplierChange}
          />
        </ListToolbar>
      )}
      {report.isPending ? (
        <RowsSkeleton />
      ) : report.isError ? (
        <LoadError onRetry={() => void report.refetch()} />
      ) : report.data.rows.length === 0 ? (
        <EmptyState
          icon={<Scale aria-hidden />}
          title={t("purchasing:bills.tieOut.emptyTitle")}
          description={t("purchasing:bills.tieOut.emptyDescription")}
        />
      ) : (
        <TieOutBody workspaceId={workspaceId} report={report.data} />
      )}
    </>
  );
}

function TieOutBody({
  workspaceId,
  report,
}: {
  workspaceId: string;
  report: TieOut;
}) {
  const { t } = useTranslation();
  return (
    <div className="@container/tie flex flex-col gap-4 p-3 sm:p-4">
      <p className="text-muted-foreground text-xs">
        {t("purchasing:bills.tieOut.explain")}
      </p>
      <ul
        aria-label={t("purchasing:bills.tieOut.totals")}
        className="grid gap-3 @2xl/tie:grid-cols-2"
      >
        {report.totals.map((total) => (
          <li
            key={total.currency}
            className="rounded-lg border border-border bg-card px-3 py-2.5"
          >
            <p className="font-medium text-xs">{total.currency}</p>
            <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              <Figure
                label={t("purchasing:bills.tieOut.openReceipts")}
                value={total.openReceipts}
                currency={total.currency}
                strong
              />
              <Figure
                label={t("purchasing:bills.tieOut.billsAhead")}
                value={total.billsAhead}
                currency={total.currency}
                strong
              />
              <Figure
                label={t("purchasing:bills.tieOut.receivedValue")}
                value={total.receivedValue}
                currency={total.currency}
              />
              <Figure
                label={t("purchasing:bills.tieOut.billedValue")}
                value={total.billedValue}
                currency={total.currency}
              />
            </dl>
          </li>
        ))}
      </ul>
      <div className="overflow-hidden rounded-md border border-border bg-card">
        <div
          aria-hidden
          className="hidden grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))] gap-3 border-border/60 border-b px-3 py-2 font-medium text-muted-foreground text-xs @3xl/tie:grid"
        >
          <span>{t("purchasing:bills.tieOut.line")}</span>
          <span className="text-end">
            {t("purchasing:bills.tieOut.received")}
          </span>
          <span className="text-end">
            {t("purchasing:bills.tieOut.billed")}
          </span>
          <span className="text-end">
            {t("purchasing:bills.tieOut.receiptPrice")}
          </span>
          <span className="text-end">
            {t("purchasing:bills.tieOut.openReceipts")}
          </span>
          <span className="text-end">
            {t("purchasing:bills.tieOut.billsAhead")}
          </span>
        </div>
        <ul
          aria-label={t("purchasing:bills.tieOut.lines")}
          className="divide-y divide-border/60"
        >
          {report.rows.map((row) => (
            <TieOutLine
              key={row.orderLineId}
              workspaceId={workspaceId}
              row={row}
            />
          ))}
        </ul>
      </div>
      {report.truncated && (
        <p className="text-muted-foreground text-xs">
          {t("purchasing:bills.tieOut.truncated")}
        </p>
      )}
    </div>
  );
}

function Figure({
  label,
  value,
  currency,
  strong,
}: {
  label: string;
  value: string;
  currency: string;
  strong?: boolean;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className={strong ? "font-semibold tabular-nums" : "tabular-nums"}>
        <Money value={value} currency={currency} />
      </dd>
    </div>
  );
}

function TieOutLine({
  workspaceId,
  row,
}: {
  workspaceId: string;
  row: TieOutRow;
}) {
  const { t } = useTranslation();
  const cell = (label: string, value: ReactNode) => (
    <div className="flex items-baseline justify-between gap-3 text-sm @3xl/tie:block @3xl/tie:text-end">
      <span className="text-muted-foreground text-xs @3xl/tie:sr-only">
        {label}
      </span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
  return (
    <li className="grid gap-1 px-3 py-2.5 @3xl/tie:grid-cols-[minmax(0,2fr)_repeat(5,minmax(0,1fr))] @3xl/tie:items-center @3xl/tie:gap-3">
      <div className="min-w-0">
        <p className="break-words text-sm">{row.description}</p>
        <p className="text-muted-foreground text-xs">
          <Link
            to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
            params={{ workspaceId, orderId: row.orderId }}
            className={`font-mono ${TEXT_LINK}`}
          >
            {row.orderNumber}
          </Link>
          {" · "}
          {row.supplierName}
          {row.itemNumber ? ` · ${row.itemNumber}` : ""}
        </p>
      </div>
      {cell(t("purchasing:bills.tieOut.received"), trimZeros(row.received))}
      {cell(t("purchasing:bills.tieOut.billed"), trimZeros(row.billed))}
      {cell(
        t("purchasing:bills.tieOut.receiptPrice"),
        <Money value={row.receiptPrice} currency={row.currency} decimals={6} />,
      )}
      {cell(
        t("purchasing:bills.tieOut.openReceipts"),
        <Money value={row.openReceipts} currency={row.currency} />,
      )}
      {cell(
        t("purchasing:bills.tieOut.billsAhead"),
        <Money value={row.billsAhead} currency={row.currency} />,
      )}
    </li>
  );
}

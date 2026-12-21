import { Link } from "@tanstack/react-router";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { CompanyTotal } from "@/components/finance/company-total";
import { useTaxRows } from "@/components/finance/tax-totals";
import { useFormatQuantity } from "@/components/inventory/quantity";
import {
  MetaLine,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { ConfirmStep, trimZeros } from "@/components/purchasing/quote-ui";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type { Invoice, InvoiceLine } from "@/fetchers/sales/invoices";
import type { InvoiceMutations } from "@/hooks/mutations/sales/use-invoice-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { InvoiceLineDialog } from "./invoice-line-dialog";
import { can, lineName, useInvoiceError } from "./invoice-ui";
import { SalesMoney } from "./money";

// Lines and their amounts line up in columns when the section has room, and
// stack under the line's name when it doesn't.
const COLUMNS =
  "@2xl/lines:grid-cols-[minmax(0,1fr)_7.5rem_8rem_7rem_2rem] @2xl/lines:gap-x-4";

/** The lines of an invoice with the API's totals under them. */
export function InvoiceLinesSection({
  workspaceId,
  invoice,
  mutations,
}: {
  workspaceId: string;
  invoice: Invoice;
  mutations: InvoiceMutations;
}) {
  const { t } = useTranslation();
  const explain = useInvoiceError();
  const editable = can(invoice, "edit");
  const [form, setForm] = useState<{ line: InvoiceLine | null } | null>(null);
  const [removing, setRemoving] = useState<InvoiceLine | null>(null);

  return (
    <RecordSection
      id="invoice-lines-heading"
      title={t("sales:invoices.lines.title")}
      actions={
        editable && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => setForm({ line: null })}
          >
            <Plus aria-hidden />
            {t("sales:invoices.lines.add")}
          </Button>
        )
      }
    >
      {invoice.lines.length === 0 ? (
        <SectionEmpty>
          {editable
            ? t("sales:invoices.lines.emptyEditable")
            : t("sales:invoices.lines.empty")}
        </SectionEmpty>
      ) : (
        <div className="@container/lines overflow-hidden rounded-md border border-border bg-card">
          <div
            aria-hidden
            className={cn(
              "hidden border-border/60 border-b bg-muted/40 px-3 py-1.5 font-medium text-muted-foreground text-xs @2xl/lines:grid",
              COLUMNS,
            )}
          >
            <span>{t("sales:invoices.lines.description")}</span>
            <span className="text-end">
              {t("sales:invoices.lines.quantity")}
            </span>
            <span className="text-end">
              {t("sales:invoices.lines.unitPrice")}
            </span>
            <span className="text-end">{t("sales:invoices.lines.amount")}</span>
            <span />
          </div>
          <ol className="divide-y divide-border/60">
            {invoice.lines.map((line) => (
              <LineRow
                key={line.id}
                workspaceId={workspaceId}
                currency={invoice.currency}
                line={line}
                onEdit={editable ? () => setForm({ line }) : undefined}
                onRemove={editable ? () => setRemoving(line) : undefined}
              />
            ))}
          </ol>
          <InvoiceTotals invoice={invoice} />
        </div>
      )}

      {form && (
        <InvoiceLineDialog
          key={form.line?.id ?? "new"}
          workspaceId={workspaceId}
          invoice={invoice}
          line={form.line}
          mutations={mutations}
          open
          onOpenChange={(open) => !open && setForm(null)}
        />
      )}
      <ConfirmStep
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={t("sales:invoices.lines.removeTitle")}
        description={removing ? lineName(removing) : ""}
        action={t("sales:invoices.lines.remove")}
        destructive
        pending={mutations.removeLine.isPending}
        onConfirm={() =>
          removing &&
          mutations.removeLine.mutate(removing.id, {
            onSuccess: () => {
              toast.success(t("sales:invoices.toast.lineRemoved"));
              setRemoving(null);
            },
            onError: (caught) => toast.error(explain(caught)),
          })
        }
      />
    </RecordSection>
  );
}

function LineRow({
  workspaceId,
  currency,
  line,
  onEdit,
  onRemove,
}: {
  workspaceId: string;
  currency: string;
  line: InvoiceLine;
  onEdit?: () => void;
  onRemove?: () => void;
}) {
  const { t } = useTranslation();
  const quantity = useFormatQuantity();
  const { canReadItems } = useWorkspacePermission();
  const label = t("sales:invoices.lines.actionsFor", { name: lineName(line) });
  const discount =
    line.discountPercent !== null && Number(line.discountPercent) > 0
      ? t("sales:invoices.lines.lessPercent", {
          percent: trimZeros(line.discountPercent),
        })
      : null;

  return (
    <li
      className={cn(
        "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 px-3 py-2.5",
        COLUMNS,
      )}
    >
      <div className="min-w-0 space-y-0.5">
        <p className="break-words font-medium text-sm">{lineName(line)}</p>
        <MetaLine
          parts={[
            line.item &&
              (canReadItems() ? (
                <Link
                  key="item"
                  to="/dashboard/workspace/$workspaceId/items/item/$itemId"
                  params={{ workspaceId, itemId: line.item.id }}
                  className={cn("font-mono", TEXT_LINK)}
                >
                  {line.item.number}
                </Link>
              ) : (
                <span key="item" className="font-mono">
                  {line.item.number}
                </span>
              )),
            line.customerPartNumber &&
              t("sales:invoices.lines.part", {
                number: line.customerPartNumber,
              }),
            line.taxCode &&
              t("sales:taxes.row", {
                code: line.taxCode,
                rate: trimZeros(line.taxRate),
              }),
            line.orderLine &&
              t("sales:invoices.lines.ofOrder", {
                billed: quantity(line.orderLine.invoicedQuantity, null),
                ordered: quantity(line.orderLine.quantity, line.unitCode),
              }),
          ]}
        />
      </div>

      {/* One line under the name on narrow screens. */}
      <div className="col-span-2 flex flex-wrap items-baseline justify-between gap-x-3 text-sm @2xl/lines:hidden">
        <span className="text-muted-foreground tabular-nums">
          {quantity(line.quantity, line.unitCode)}
          {" × "}
          <SalesMoney value={line.unitPrice} currency={currency} decimals={6} />
          {discount && ` · ${discount}`}
        </span>
        <SalesMoney
          value={line.amount}
          currency={currency}
          className="ms-auto font-medium"
        />
      </div>

      <div className="hidden text-end text-sm tabular-nums @2xl/lines:block">
        {quantity(line.quantity, line.unitCode)}
      </div>
      <div className="hidden text-end text-sm @2xl/lines:block">
        <SalesMoney value={line.unitPrice} currency={currency} decimals={6} />
        {discount && (
          <div className="text-muted-foreground text-xs">{discount}</div>
        )}
      </div>
      <div className="hidden text-end font-medium text-sm @2xl/lines:block">
        <SalesMoney value={line.amount} currency={currency} />
      </div>

      <div className="col-start-2 row-start-1 @2xl/lines:col-start-5">
        {onEdit && onRemove && (
          <Menu>
            <MenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={label}
                  title={label}
                />
              }
            >
              <MoreHorizontal aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={onEdit}>
                <Pencil aria-hidden />
                {t("sales:invoices.lines.edit")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={onRemove}>
                <Trash2 aria-hidden />
                {t("sales:invoices.lines.remove")}
              </MenuItem>
            </MenuPopup>
          </Menu>
        )}
      </div>
    </li>
  );
}

/** The lines, the tax, then the total, as the API adds them up. */
function InvoiceTotals({ invoice }: { invoice: Invoice }) {
  const { t } = useTranslation();
  const perCode = useTaxRows(invoice.taxes);
  const row = (label: string, value: string | null, strong = false) => (
    <div className="flex items-baseline justify-between gap-6">
      <dt className={strong ? "font-medium" : "text-muted-foreground"}>
        {label}
      </dt>
      <dd className={strong ? "font-semibold" : undefined}>
        <SalesMoney value={value} currency={invoice.currency} />
      </dd>
    </div>
  );
  return (
    <dl className="ms-auto w-full max-w-xs space-y-1 border-border/60 border-t px-3 py-2.5 text-sm @2xl/lines:pe-[3.75rem]">
      {!invoice.pricesHidden && (perCode || Number(invoice.taxPercent) > 0) && (
        <>
          {row(t("sales:invoices.totals.subtotal"), invoice.subtotal)}
          {perCode
            ? perCode.map((entry) => (
                <Fragment key={entry.key}>
                  {row(entry.label, entry.tax)}
                </Fragment>
              ))
            : row(
                t("sales:invoices.totals.tax", {
                  percent: trimZeros(invoice.taxPercent),
                }),
                invoice.tax,
              )}
        </>
      )}
      {row(t("sales:invoices.totals.total"), invoice.total, true)}
      <CompanyTotal document={invoice} />
    </dl>
  );
}

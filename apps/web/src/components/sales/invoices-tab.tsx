import { useNavigate } from "@tanstack/react-router";
import { Download, Plus, ReceiptText, SearchX } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
import {
  type BulkFieldOption,
  BulkUpdateDialog,
} from "@/components/list-toolkit/bulk-update-dialog";
import {
  ListToolkitMenus,
  SelectionBar,
  ToolkitRow,
  useListToolkit,
  useRowSelection,
} from "@/components/list-toolkit/list-toolkit";
import {
  EmptyState,
  FILTER_DATE,
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { ListPager } from "@/components/purchasing/quote-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  INVOICES_PAGE,
  type InvoiceSort,
  type InvoiceSummary,
} from "@/fetchers/sales/invoices";
import { useExportInvoices } from "@/hooks/mutations/sales/use-invoice-mutations";
import { invoiceKeys, useInvoices } from "@/hooks/queries/sales/use-invoices";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { toast } from "@/lib/toast";
import { InvoiceCreateDialog } from "./invoice-create-dialog";
import {
  INVOICE_STATUSES,
  InvoiceDay,
  invoiceLink,
  useInvoiceApp,
} from "./invoice-ui";
import { InvoicesOwedStrip } from "./invoices-owed";
import { SalesMoney } from "./money";
import { InvoiceStatusBadge, useInvoiceStatusLabels } from "./status";

const SORTS = [
  "-created",
  "dueDate",
  "-invoiceDate",
  "customer",
  "-total",
] as const satisfies readonly InvoiceSort[];
const STATUS_CHOICES = [...INVOICE_STATUSES, "overdue"] as const;
// What a saved view keeps: the filters, search and sort in the address.
const VIEW_KEYS = ["q", "status", "customerId", "from", "to", "sort"];

/** The address as the API's filters. */
function invoiceFilters(search: ModuleSearch) {
  const status = STATUS_CHOICES.find((value) => value === search.status);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(search.customerId ? { customerId: search.customerId } : {}),
    ...(search.from ? { from: search.from } : {}),
    ...(search.to ? { to: search.to } : {}),
  };
}

export function InvoicesTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const app = useInvoiceApp(workspaceId);
  const labels = useInvoiceStatusLabels();
  const {
    canCreateSalesInvoices,
    canReadCustomers,
    canReadSalesPrices,
    canUpdateSalesInvoices,
  } = useWorkspacePermission();
  const canBulk = canUpdateSalesInvoices();
  const [bulkOpen, setBulkOpen] = useState(false);
  // Without Sales there are only customers to invoice, so they must be seen.
  const canCreate =
    canCreateSalesInvoices() && (app === "sales" || canReadCustomers());
  const [creating, setCreating] = useState(false);
  const exportList = useExportInvoices(workspaceId);
  const [text, setText] = useState(search.q ?? "");

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q, page: "" }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const filters = invoiceFilters(search);
  const page = Math.max(1, Math.floor(Number(search.page)) || 1);
  const sort = SORTS.find((value) => value === search.sort) ?? "-created";
  const list = useInvoices(workspaceId, {
    ...filters,
    sort,
    limit: String(INVOICES_PAGE),
    offset: String((page - 1) * INVOICES_PAGE),
  });
  const invoices = list.data?.invoices ?? [];
  const filtered = Object.keys(filters).length > 0;
  const toolkit = useListToolkit({
    workspaceId,
    list: "sales-invoices",
    keys: VIEW_KEYS,
    address: search,
    onApply: onSearchChange,
    columns: [
      { id: "reference", label: t("sales:invoices.fields.order") },
      { id: "customerPo", label: t("sales:invoices.fields.customerPo") },
      { id: "due", label: t("sales:invoices.fields.dueDate") },
      { id: "total", label: t("records:listTools.col.total") },
      { id: "status", label: t("records:listTools.col.status") },
    ],
  });
  const selection = useRowSelection(
    invoices.map((invoice) => invoice.id),
    JSON.stringify([filters, search.sort, search.page]),
  );
  const bulkFields: BulkFieldOption[] = [
    {
      name: "dueDate",
      label: t("sales:invoices.fields.dueDate"),
      kind: "day",
    },
  ];
  const change = (patch: ModuleSearch) =>
    onSearchChange({ ...patch, page: "" });
  const clear = () => {
    setText("");
    change({ q: "", status: "", customerId: "", from: "", to: "" });
  };
  const newButton = (
    <Button size="sm" onClick={() => setCreating(true)}>
      <Plus aria-hidden />
      {t("sales:invoices.new")}
    </Button>
  );

  return (
    <>
      <PageActions>
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("sales:invoices.new")}
            onClick={() => setCreating(true)}
          />
        )}
      </PageActions>
      <InvoicesOwedStrip
        workspaceId={workspaceId}
        customerId={search.customerId}
        className="px-3 pt-3 sm:px-4"
        onOpen={(status) => change({ status })}
      />
      <ListToolbar
        trailing={
          <>
            <ListToolkitMenus toolkit={toolkit} />
            <Button
              variant="outline"
              size="sm"
              className="h-7.5 text-xs sm:h-7.5 sm:text-xs"
              title={t("sales:invoices.list.export")}
              loading={exportList.isPending}
              onClick={() =>
                exportList.mutate(filters, {
                  onSuccess: ({ truncated }) => {
                    if (truncated) {
                      toast.warning(t("sales:invoices.toast.exportCut"));
                    }
                  },
                  onError: () =>
                    toast.error(t("sales:invoices.toast.exportFailed")),
                })
              }
            >
              <Download aria-hidden />
              <span className="max-sm:sr-only">
                {t("sales:invoices.list.export")}
              </span>
            </Button>
          </>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("sales:invoices.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("sales:invoices.fields.status")}
          noneLabel={t("sales:invoices.list.anyStatus")}
          value={filters.status ?? null}
          onChange={(value) => change({ status: value ?? "" })}
          options={STATUS_CHOICES.map((value) => ({
            value,
            label:
              value === "overdue"
                ? t("sales:invoices.list.overdue")
                : labels[value],
          }))}
        />
        {canReadCustomers() && (
          <CustomerPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("sales:invoices.fields.customer")}
            noneLabel={t("sales:invoices.list.anyCustomer")}
            value={search.customerId ?? null}
            onChange={(customerId) => change({ customerId: customerId ?? "" })}
          />
        )}
        <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <span aria-hidden>{t("sales:invoices.list.dateFrom")}</span>
          <Input
            type="date"
            className={FILTER_DATE}
            aria-label={t("sales:invoices.list.from")}
            title={t("sales:invoices.list.from")}
            max={search.to}
            value={search.from ?? ""}
            onChange={(event) => change({ from: event.target.value })}
          />
        </span>
        <span className="flex items-center gap-1.5 text-muted-foreground text-xs">
          <span aria-hidden>{t("sales:invoices.list.dateTo")}</span>
          <Input
            type="date"
            className={FILTER_DATE}
            aria-label={t("sales:invoices.list.to")}
            title={t("sales:invoices.list.to")}
            min={search.from}
            value={search.to ?? ""}
            onChange={(event) => change({ to: event.target.value })}
          />
        </span>
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("sales:invoices.list.sort")}
          value={sort}
          onChange={(value) => change({ sort: value ?? "" })}
          options={[
            { value: "-created", label: t("sales:invoices.list.sortNewest") },
            { value: "dueDate", label: t("sales:invoices.list.sortDue") },
            {
              value: "-invoiceDate",
              label: t("sales:invoices.list.sortInvoiceDate"),
            },
            { value: "customer", label: t("sales:invoices.list.sortCustomer") },
            ...(canReadSalesPrices()
              ? [{ value: "-total", label: t("sales:invoices.list.sortTotal") }]
              : []),
          ]}
        />
      </ListToolbar>

      {list.isPending ? (
        <RowsSkeleton />
      ) : list.isError ? (
        <LoadError onRetry={() => void list.refetch()} />
      ) : invoices.length === 0 ? (
        filtered || page > 1 ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("sales:invoices.list.noMatchTitle")}
            description={t("sales:invoices.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("sales:invoices.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<ReceiptText aria-hidden />}
            title={t("sales:invoices.list.emptyTitle")}
            description={
              app === "sales"
                ? t("sales:invoices.list.emptyDescription")
                : t("sales:invoices.list.emptyServiceDescription")
            }
            action={canCreate ? newButton : undefined}
          />
        )
      ) : (
        <>
          {canBulk && (
            <SelectionBar
              selection={selection}
              rowCount={invoices.length}
              onBulk={() => setBulkOpen(true)}
            />
          )}
          <ListRows label={t("sales:tabs.invoices")}>
            {invoices.map((invoice) => (
              <ToolkitRow
                key={invoice.id}
                selection={canBulk ? selection : null}
                id={invoice.id}
                label={t("records:listTools.selectRow", {
                  name: invoice.number,
                })}
              >
                <InvoiceRow
                  link={invoiceLink(app, workspaceId, invoice.id)}
                  invoice={invoice}
                  show={toolkit.visible}
                />
              </ToolkitRow>
            ))}
          </ListRows>
          <ListPager
            page={page}
            total={list.data.total}
            pageSize={INVOICES_PAGE}
            onPage={(next) =>
              onSearchChange({ page: next === 1 ? "" : String(next) })
            }
          />
        </>
      )}

      {bulkOpen && (
        <BulkUpdateDialog
          workspaceId={workspaceId}
          list="sales-invoices"
          fields={bulkFields}
          rows={invoices
            .filter((invoice) => selection.isChosen(invoice.id))
            .map((invoice) => ({
              id: invoice.id,
              label: `${invoice.number} · ${invoice.customer.name}`,
            }))}
          invalidate={invoiceKeys.all(workspaceId)}
          onOpenChange={setBulkOpen}
          onDone={selection.clear}
        />
      )}
      {canCreate && (
        <InvoiceCreateDialog
          workspaceId={workspaceId}
          customerId={search.customerId}
          withOrders={app === "sales"}
          open={creating}
          onOpenChange={setCreating}
          onCreated={({ id }) =>
            void navigate({
              to:
                app === "sales"
                  ? "/dashboard/workspace/$workspaceId/sales/invoices/$invoiceId"
                  : "/dashboard/workspace/$workspaceId/service/invoices/$invoiceId",
              params: { workspaceId, invoiceId: id },
            })
          }
        />
      )}
    </>
  );
}

function InvoiceRow({
  invoice,
  link,
  show,
}: {
  invoice: InvoiceSummary;
  link: ReturnType<typeof invoiceLink>;
  /** The list's column chooser. */
  show: (column: string) => boolean;
}) {
  const { t } = useTranslation();
  return (
    <ListRowLink
      link={link}
      number={invoice.number}
      title={
        invoice.kind === "credit_note"
          ? t("sales:invoices.creditNoteTitle", { name: invoice.customer.name })
          : invoice.customer.name
      }
      muted={invoice.status === "paid" || invoice.status === "voided"}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              show("reference")
                ? (invoice.order?.number ?? invoice.serviceJob?.number)
                : null,
              show("customerPo") ? invoice.customerPo : null,
              invoice.status === "voided" || !show("due") ? null : (
                <InvoiceDay key="day" invoice={invoice} />
              ),
            ]}
          />
          {show("total") && (
            <SalesMoney
              value={invoice.total}
              currency={invoice.currency}
              className="font-medium text-xs max-sm:order-1 sm:w-28 sm:text-end"
            />
          )}
          {show("status") && (
            <InvoiceStatusBadge
              status={invoice.status}
              className="sm:min-w-24 sm:justify-start"
            />
          )}
        </>
      }
    />
  );
}

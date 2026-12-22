import { useNavigate } from "@tanstack/react-router";
import { Building2, Plus, SearchX, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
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
  FILTER_SELECT,
  HeaderAction,
  ListRowLink,
  ListRows,
  ListToolbar,
  LoadError,
  MetaLine,
  MoreActions,
  OptionSelect,
  RowsSkeleton,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type {
  CustomerListQuery,
  CustomerSummary,
} from "@/fetchers/customers/customers";
import {
  customerKeys,
  useCustomers,
  useCustomerTypes,
} from "@/hooks/queries/customers/use-customers";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { CustomerFormDialog } from "./customer-form-dialog";
import { type CustomerApp, customerLink, customerTo } from "./customer-parts";
import {
  CUSTOMER_RECORD,
  CUSTOMER_STATUSES,
  CustomerStatusBadge,
  useCustomerStatusLabels,
} from "./customer-ui";
import { ImportCustomersDialog } from "./import-customers-dialog";

// What a saved view keeps: the filters and search in the address.
const VIEW_KEYS = ["q", "status", "kind"];

/** Customers are shared: the Sales and Service modules both list them. */
export type { CustomerApp } from "./customer-parts";

/** The address as the API's filters; a made-up status is left out. */
export function customerQuery(search: {
  q?: string;
  status?: string;
  kind?: string;
}): CustomerListQuery {
  const status = CUSTOMER_STATUSES.find((value) => value === search.status);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(search.kind ? { type: search.kind } : {}),
  };
}

export function CustomersList({
  workspaceId,
  search,
  onSearchChange,
  app,
}: ModuleTabProps & { app: CustomerApp }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const statusLabels = useCustomerStatusLabels();
  const { canCreateCustomers, canUpdateCustomers } = useWorkspacePermission();
  const canCreate = canCreateCustomers();
  // An import can also change customers, so it takes both rights.
  const canImport = canCreate && canUpdateCustomers();
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [text, setText] = useState(search.q ?? "");
  const query = customerQuery(search);
  const customers = useCustomers(workspaceId, query);
  const types = useCustomerTypes(workspaceId).data?.types ?? [];

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const rows = customers.data?.pages.flatMap((page) => page.customers) ?? [];
  const total = customers.data?.pages[0]?.total ?? 0;
  const filtered = Object.keys(query).length > 0;
  const canBulk = canUpdateCustomers();
  const [bulkOpen, setBulkOpen] = useState(false);
  const toolkit = useListToolkit({
    workspaceId,
    list: "customers",
    keys: VIEW_KEYS,
    address: search,
    onApply: onSearchChange,
    columns: [
      { id: "type", label: t("customers:fields.type") },
      { id: "contact", label: t("customers:fields.contact") },
      { id: "owner", label: t("customers:fields.owner") },
      { id: "status", label: t("customers:fields.status") },
    ],
  });
  const selection = useRowSelection(
    rows.map((row) => row.id),
    JSON.stringify(query),
  );
  const bulkFields: BulkFieldOption[] = [
    {
      name: "status",
      label: t("customers:fields.status"),
      kind: "choice",
      options: CUSTOMER_STATUSES.map((value) => ({
        value,
        label: statusLabels[value],
      })),
    },
    {
      name: "ownerId",
      label: t("customers:fields.owner"),
      kind: "member",
      clearable: true,
    },
  ];
  const clear = () => {
    setText("");
    onSearchChange({ q: "", status: "", kind: "" });
  };

  return (
    <>
      <PageActions>
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("customers:new")}
            onClick={() => setAdding(true)}
          />
        )}
        {canImport && (
          <MoreActions
            actions={[
              {
                id: "import",
                label: t("customers:import.action"),
                icon: Upload,
                onSelect: () => setImporting(true),
              },
            ]}
          />
        )}
      </PageActions>
      <ListToolbar
        trailing={
          <>
            <ListToolkitMenus toolkit={toolkit} />
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType={CUSTOMER_RECORD}
              query={query}
            />
          </>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("customers:list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("customers:fields.status")}
          noneLabel={t("customers:list.anyStatus")}
          value={query.status ?? null}
          onChange={(value) => onSearchChange({ status: value ?? "" })}
          options={CUSTOMER_STATUSES.map((value) => ({
            value,
            label: statusLabels[value],
          }))}
        />
        {types.length > 0 && (
          <OptionSelect
            size="sm"
            className={FILTER_SELECT}
            label={t("customers:fields.type")}
            noneLabel={t("customers:list.anyType")}
            value={query.type ?? null}
            onChange={(value) => onSearchChange({ kind: value ?? "" })}
            options={types.map(({ type }) => ({ value: type, label: type }))}
          />
        )}
      </ListToolbar>

      {customers.isPending ? (
        <RowsSkeleton />
      ) : customers.isError ? (
        <LoadError onRetry={() => void customers.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("customers:list.noMatchTitle")}
            description={t("customers:list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("customers:list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Building2 aria-hidden />}
            title={t("customers:list.emptyTitle")}
            description={t("customers:list.emptyDescription")}
            action={
              canCreate ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" onClick={() => setAdding(true)}>
                    <Plus aria-hidden />
                    {t("customers:new")}
                  </Button>
                  {canImport && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setImporting(true)}
                    >
                      <Upload aria-hidden />
                      {t("customers:import.action")}
                    </Button>
                  )}
                </div>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          {canBulk && (
            <SelectionBar
              selection={selection}
              rowCount={rows.length}
              onBulk={() => setBulkOpen(true)}
            />
          )}
          <ListRows label={t("sales:tabs.customers")}>
            {rows.map((customer) => (
              <ToolkitRow
                key={customer.id}
                selection={canBulk ? selection : null}
                id={customer.id}
                label={t("records:listTools.selectRow", {
                  name: customer.name,
                })}
              >
                <CustomerRow
                  workspaceId={workspaceId}
                  customer={customer}
                  app={app}
                  show={toolkit.visible}
                />
              </ToolkitRow>
            ))}
          </ListRows>
          <div className="flex flex-wrap items-center gap-3 px-3 py-3 text-muted-foreground text-xs sm:px-4">
            <span role="status">
              {t("customers:list.shown", { shown: rows.length, count: total })}
            </span>
            {customers.hasNextPage && (
              <Button
                variant="outline"
                size="sm"
                loading={customers.isFetchingNextPage}
                onClick={() => void customers.fetchNextPage()}
              >
                {t("customers:list.more")}
              </Button>
            )}
          </div>
        </>
      )}

      {bulkOpen && (
        <BulkUpdateDialog
          workspaceId={workspaceId}
          list="customers"
          fields={bulkFields}
          rows={rows
            .filter((row) => selection.isChosen(row.id))
            .map((row) => ({
              id: row.id,
              label: `${row.number} · ${row.name}`,
            }))}
          invalidate={customerKeys.all(workspaceId)}
          onOpenChange={setBulkOpen}
          onDone={selection.clear}
        />
      )}
      {canCreate && (
        <CustomerFormDialog
          workspaceId={workspaceId}
          open={adding}
          onOpenChange={setAdding}
          onSaved={(customer) =>
            void navigate({
              to: customerTo(app),
              params: { workspaceId, customerId: customer.id },
            })
          }
        />
      )}
      {canImport && (
        <ImportCustomersDialog
          workspaceId={workspaceId}
          open={importing}
          onOpenChange={setImporting}
        />
      )}
    </>
  );
}

function CustomerRow({
  workspaceId,
  customer,
  app,
  show,
}: {
  workspaceId: string;
  customer: CustomerSummary;
  app: CustomerApp;
  /** The list's column chooser. */
  show: (column: string) => boolean;
}) {
  return (
    <ListRowLink
      link={customerLink(app, workspaceId, customer.id)}
      number={customer.number}
      title={customer.name}
      muted={customer.status === "inactive"}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              show("type") ? customer.type : null,
              show("contact") ? customer.contact?.name : null,
              show("owner") ? customer.owner?.name : null,
            ]}
          />
          {show("status") && <CustomerStatusBadge status={customer.status} />}
        </>
      }
    />
  );
}

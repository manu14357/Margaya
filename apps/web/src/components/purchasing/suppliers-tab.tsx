import { useNavigate } from "@tanstack/react-router";
import { Building2, Plus, SearchX, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import {
  ListToolkitMenus,
  useListToolkit,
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
  SupplierListQuery,
  SupplierSummary,
} from "@/fetchers/purchasing/suppliers";
import { usePurchasingSettings } from "@/hooks/queries/purchasing/use-purchase-requests";
import { useSuppliers } from "@/hooks/queries/purchasing/use-suppliers";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { ImportSuppliersDialog } from "./import-suppliers-dialog";
import { SupplierFormDialog } from "./supplier-form-dialog";
import {
  SUPPLIER_RECORD,
  SUPPLIER_STATUSES,
  SupplierApprovalMark,
  SupplierStatusBadge,
  supplierLink,
  useSupplierStatusLabels,
} from "./supplier-ui";

const APPROVALS = ["approved", "not_approved"] as const;
// What a saved view keeps: the filters and search in the address.
const VIEW_KEYS = ["q", "status", "view", "kind"];

/** The address as the API's filters; a made-up value is left out. */
export function supplierQuery(search: {
  q?: string;
  status?: string;
  view?: string;
  kind?: string;
}): SupplierListQuery {
  const status = SUPPLIER_STATUSES.find((value) => value === search.status);
  const approval = APPROVALS.find((value) => value === search.view);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(approval ? { approval } : {}),
    ...(search.kind ? { stage: search.kind } : {}),
  };
}

export function SuppliersTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const statusLabels = useSupplierStatusLabels();
  const { canCreateSuppliers, canUpdateSuppliers } = useWorkspacePermission();
  const canCreate = canCreateSuppliers();
  // An import can also change suppliers, so it takes both rights.
  const canImport = canCreate && canUpdateSuppliers();
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [text, setText] = useState(search.q ?? "");
  const query = supplierQuery(search);
  const suppliers = useSuppliers(workspaceId, query);
  const settings = usePurchasingSettings(workspaceId);
  const stages = settings.data?.supplierStages ?? [];

  // The box is local while typing; the address follows a moment later.
  useEffect(() => setText(search.q ?? ""), [search.q]);
  useEffect(() => {
    const q = text.trim();
    if (q === (search.q ?? "")) return;
    const timer = setTimeout(() => onSearchChange({ q }), 250);
    return () => clearTimeout(timer);
  }, [text, search.q, onSearchChange]);

  const rows = suppliers.data?.pages.flatMap((page) => page.suppliers) ?? [];
  const total = suppliers.data?.pages[0]?.total ?? 0;
  const filtered = Object.keys(query).length > 0;
  const toolkit = useListToolkit({
    workspaceId,
    list: "suppliers",
    keys: VIEW_KEYS,
    address: search,
    onApply: onSearchChange,
    columns: [
      { id: "stage", label: t("purchasing:suppliers.fields.stage") },
      { id: "contact", label: t("purchasing:suppliers.fields.contact") },
      { id: "items", label: t("records:listTools.col.items") },
      { id: "approval", label: t("records:listTools.col.approval") },
      { id: "status", label: t("records:listTools.col.status") },
    ],
  });
  const clear = () => {
    setText("");
    onSearchChange({ q: "", status: "", view: "", kind: "" });
  };

  return (
    <>
      <PageActions>
        {canCreate && (
          <HeaderAction
            icon={Plus}
            label={t("purchasing:suppliers.new")}
            onClick={() => setAdding(true)}
          />
        )}
        {canImport && (
          <MoreActions
            actions={[
              {
                id: "import",
                label: t("purchasing:suppliers.import.action"),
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
              recordType={SUPPLIER_RECORD}
              query={query}
            />
          </>
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("purchasing:suppliers.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("purchasing:suppliers.fields.status")}
          noneLabel={t("purchasing:suppliers.list.anyStatus")}
          value={query.status ?? null}
          onChange={(value) => onSearchChange({ status: value ?? "" })}
          options={SUPPLIER_STATUSES.map((value) => ({
            value,
            label: statusLabels[value],
          }))}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("purchasing:suppliers.approval.title")}
          noneLabel={t("purchasing:suppliers.list.anyApproval")}
          value={query.approval ?? null}
          onChange={(value) => onSearchChange({ view: value ?? "" })}
          options={[
            {
              value: "approved",
              label: t("purchasing:suppliers.approval.approved"),
            },
            {
              value: "not_approved",
              label: t("purchasing:suppliers.approval.notApproved"),
            },
          ]}
        />
        {stages.length > 0 && (
          <OptionSelect
            size="sm"
            className={FILTER_SELECT}
            label={t("purchasing:suppliers.fields.stage")}
            noneLabel={t("purchasing:suppliers.list.anyStage")}
            value={query.stage ?? null}
            onChange={(value) => onSearchChange({ kind: value ?? "" })}
            options={stages.map((stage) => ({ value: stage, label: stage }))}
          />
        )}
      </ListToolbar>

      {suppliers.isPending ? (
        <RowsSkeleton />
      ) : suppliers.isError ? (
        <LoadError onRetry={() => void suppliers.refetch()} />
      ) : rows.length === 0 ? (
        filtered ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("purchasing:suppliers.list.noMatchTitle")}
            description={t("purchasing:suppliers.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("purchasing:suppliers.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<Building2 aria-hidden />}
            title={t("purchasing:suppliers.list.emptyTitle")}
            description={t("purchasing:suppliers.list.emptyDescription")}
            action={
              canCreate ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" onClick={() => setAdding(true)}>
                    <Plus aria-hidden />
                    {t("purchasing:suppliers.new")}
                  </Button>
                  {canImport && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setImporting(true)}
                    >
                      <Upload aria-hidden />
                      {t("purchasing:suppliers.import.action")}
                    </Button>
                  )}
                </div>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("purchasing:tabs.suppliers")}>
            {rows.map((supplier) => (
              <li key={supplier.id}>
                <SupplierListRow
                  workspaceId={workspaceId}
                  supplier={supplier}
                  approvalRequired={
                    settings.data?.requireApprovedSupplier ?? false
                  }
                  show={toolkit.visible}
                />
              </li>
            ))}
          </ListRows>
          <div className="flex flex-wrap items-center gap-3 px-3 py-3 text-muted-foreground text-xs sm:px-4">
            <span role="status">
              {t("purchasing:suppliers.list.shown", {
                shown: rows.length,
                count: total,
              })}
            </span>
            {suppliers.hasNextPage && (
              <Button
                variant="outline"
                size="sm"
                loading={suppliers.isFetchingNextPage}
                onClick={() => void suppliers.fetchNextPage()}
              >
                {t("purchasing:suppliers.list.more")}
              </Button>
            )}
          </div>
        </>
      )}

      {canCreate && (
        <SupplierFormDialog
          workspaceId={workspaceId}
          open={adding}
          onOpenChange={setAdding}
          onSaved={(supplier) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/purchasing/suppliers/$supplierId",
              params: { workspaceId, supplierId: supplier.id },
            })
          }
        />
      )}
      {canImport && (
        <ImportSuppliersDialog
          workspaceId={workspaceId}
          open={importing}
          onOpenChange={setImporting}
        />
      )}
    </>
  );
}

function SupplierListRow({
  workspaceId,
  supplier,
  approvalRequired,
  show,
}: {
  workspaceId: string;
  supplier: SupplierSummary;
  approvalRequired: boolean;
  /** The list's column chooser. */
  show: (column: string) => boolean;
}) {
  const { t } = useTranslation();
  return (
    <ListRowLink
      link={supplierLink(workspaceId, supplier.id)}
      number={supplier.number}
      title={supplier.name}
      muted={supplier.status === "inactive" || supplier.status === "rejected"}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              show("stage") ? supplier.stage : null,
              show("contact") ? supplier.contact?.name : null,
              show("items") && supplier.itemCount > 0
                ? t("purchasing:suppliers.list.items", {
                    count: supplier.itemCount,
                  })
                : null,
            ]}
          />
          {show("approval") && (
            <SupplierApprovalMark
              approved={supplier.approved}
              required={approvalRequired}
              status={supplier.status}
            />
          )}
          {show("status") && <SupplierStatusBadge status={supplier.status} />}
        </>
      }
    />
  );
}

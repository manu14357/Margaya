import { FileUp, PackageCheck, Plus, SearchX } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import ExportCsvButton from "@/components/app-record/export-csv-button";
import { PageActions } from "@/components/common/page-actions";
import { CustomerPicker } from "@/components/customers/customer-picker";
import { useSearchText } from "@/components/inventory/list-parts";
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
import { useDay } from "@/components/purchasing/quote-ui";
import { Button } from "@/components/ui/button";
import type {
  UnitListQuery,
  UnitStatus,
  UnitSummary,
} from "@/fetchers/service/units";
import { useUnits } from "@/hooks/queries/service/use-units";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleSearch, ModuleTabProps } from "@/lib/module-search";
import { ImportUnitsDialog } from "./import-units-dialog";
import { ServiceItemPicker } from "./service-item-picker";
import { UnitFormDialog } from "./unit-form-dialog";
import { WarrantyBadge } from "./unit-picker";
import {
  UNIT_RECORD,
  UNIT_STATUSES,
  UnitStatusBadge,
  unitLink,
  useUnitStatusLabels,
  WARRANTY_FILTERS,
} from "./unit-ui";

/** The address as the API's filters. "kind" holds the warranty filter. */
export function unitQuery(search: ModuleSearch): UnitListQuery {
  const status = UNIT_STATUSES.find((value) => value === search.status);
  const warranty = WARRANTY_FILTERS.find((value) => value === search.kind);
  return {
    ...(search.q ? { q: search.q } : {}),
    ...(status ? { status } : {}),
    ...(warranty ? { warranty } : {}),
    ...(search.customerId ? { customerId: search.customerId } : {}),
    ...(search.itemId ? { itemId: search.itemId } : {}),
  };
}

/** Products at customers, found by serial number, customer or warranty. */
export function UnitsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const statusLabels = useUnitStatusLabels();
  const { canCreateServiceUnits, canReadCustomers, canReadItems } =
    useWorkspacePermission();
  const canCreate = canCreateServiceUnits();
  const query = unitQuery(search);
  const units = useUnits(workspaceId, query);
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);

  const rows = units.data?.pages.flatMap((page) => page.units) ?? [];
  const hasAny = units.data?.pages[0]?.hasAny ?? false;
  const clear = () => {
    setText("");
    onSearchChange({ q: "", status: "", kind: "", customerId: "", itemId: "" });
  };
  const warrantyLabels = {
    covered: t("service:units.list.warranty.covered"),
    ending: t("service:units.list.warranty.ending"),
    expired: t("service:units.list.warranty.expired"),
  };

  return (
    <>
      <PageActions>
        {canCreate && (
          <>
            <HeaderAction
              icon={Plus}
              label={t("service:units.actions.create")}
              onClick={() => setCreating(true)}
            />
            <MoreActions
              actions={[
                {
                  id: "import",
                  label: t("service:units.import.action"),
                  icon: FileUp,
                  onSelect: () => setImporting(true),
                },
              ]}
            />
          </>
        )}
      </PageActions>
      <ListToolbar
        trailing={
          rows.length > 0 ? (
            <ExportCsvButton
              workspaceId={workspaceId}
              recordType={UNIT_RECORD}
              query={query}
            />
          ) : undefined
        }
      >
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("service:units.list.search")}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("service:units.list.warrantyLabel")}
          noneLabel={t("service:units.list.warranty.any")}
          value={query.warranty ?? null}
          onChange={(value) => onSearchChange({ kind: value ?? "" })}
          options={WARRANTY_FILTERS.map((value) => ({
            value,
            label: warrantyLabels[value],
          }))}
        />
        <OptionSelect
          size="sm"
          className={FILTER_SELECT}
          label={t("service:units.list.statusLabel")}
          noneLabel={t("service:units.list.anyStatus")}
          value={query.status ?? null}
          onChange={(value) => onSearchChange({ status: value ?? "" })}
          options={UNIT_STATUSES.map((value: UnitStatus) => ({
            value,
            label: statusLabels[value],
          }))}
        />
        {canReadCustomers() && (
          <CustomerPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("service:units.fields.customer")}
            noneLabel={t("service:units.list.anyCustomer")}
            value={search.customerId ?? null}
            onChange={(customerId) =>
              onSearchChange({ customerId: customerId ?? "" })
            }
          />
        )}
        {canReadItems() && (
          <ServiceItemPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("service:units.fields.item")}
            noneLabel={t("service:units.list.anyItem")}
            value={search.itemId ?? null}
            onChange={(itemId) => onSearchChange({ itemId: itemId ?? "" })}
          />
        )}
      </ListToolbar>

      {units.isPending ? (
        <RowsSkeleton />
      ) : units.isError && rows.length === 0 ? (
        <LoadError onRetry={() => void units.refetch()} />
      ) : rows.length === 0 ? (
        hasAny ? (
          <EmptyState
            icon={<SearchX aria-hidden />}
            title={t("service:units.list.noMatchTitle")}
            description={t("service:units.list.noMatchDescription")}
            action={
              <Button variant="outline" size="sm" onClick={clear}>
                {t("service:units.list.clear")}
              </Button>
            }
          />
        ) : (
          <EmptyState
            icon={<PackageCheck aria-hidden />}
            title={t("service:units.list.emptyTitle")}
            description={t("service:units.list.emptyDescription")}
            action={
              canCreate ? (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button size="sm" onClick={() => setCreating(true)}>
                    <Plus aria-hidden />
                    {t("service:units.actions.create")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setImporting(true)}
                  >
                    <FileUp aria-hidden />
                    {t("service:units.import.action")}
                  </Button>
                </div>
              ) : undefined
            }
          />
        )
      ) : (
        <>
          <ListRows label={t("service:tabs.units")}>
            {rows.map((unit) => (
              <li key={unit.id}>
                <UnitRow workspaceId={workspaceId} unit={unit} />
              </li>
            ))}
          </ListRows>
          {units.hasNextPage && (
            <div className="flex justify-center py-3">
              <Button
                variant="outline"
                size="sm"
                loading={units.isFetchingNextPage}
                onClick={() => void units.fetchNextPage()}
              >
                {t("service:units.list.more")}
              </Button>
            </div>
          )}
        </>
      )}

      {canCreate && (
        <>
          <UnitFormDialog
            workspaceId={workspaceId}
            customerId={search.customerId}
            open={creating}
            onOpenChange={setCreating}
          />
          <ImportUnitsDialog
            workspaceId={workspaceId}
            open={importing}
            onOpenChange={setImporting}
          />
        </>
      )}
    </>
  );
}

/** One unit in a list; the customer page's units use it too. */
export function UnitRow({
  workspaceId,
  unit,
  hideCustomer,
}: {
  workspaceId: string;
  unit: UnitSummary;
  hideCustomer?: boolean;
}) {
  const { t } = useTranslation();
  const day = useDay();
  const ends = [unit.labourWarrantyEnds, unit.partsWarrantyEnds]
    .filter((value) => value !== null)
    .sort()
    .at(-1);
  return (
    <ListRowLink
      link={unitLink(workspaceId, unit.id)}
      number={
        // Always there, so the names line up; a long one is cut off.
        <span
          className="block max-w-40 truncate sm:max-w-none"
          title={unit.serialNumber ?? undefined}
        >
          {unit.serialNumber}
        </span>
      }
      title={unit.name}
      muted={unit.status === "retired"}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              !hideCustomer && unit.customer.name,
              ends &&
                t("service:units.list.warrantyUntil", { date: day(ends) }),
            ]}
          />
          {unit.status !== "in_service" && (
            <UnitStatusBadge status={unit.status} />
          )}
          <WarrantyBadge unit={unit} />
        </>
      }
    />
  );
}

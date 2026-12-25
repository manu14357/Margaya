import { Link } from "@tanstack/react-router";
import { PackageX } from "lucide-react";
import { useTranslation } from "react-i18next";
import { PagedList, useSearchText } from "@/components/inventory/list-parts";
import {
  EmptyState,
  FILTER_SELECT,
  ListRowLink,
  ListToolbar,
  MetaLine,
  OptionSelect,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import type { SupplierReturnSummary } from "@/fetchers/purchasing/returns";
import { useSupplierReturns } from "@/hooks/queries/purchasing/use-supplier-returns";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import type { ModuleTabProps } from "@/lib/module-search";
import { ReturnStatusBadge, useReturnStatusLabels } from "./return-dialogs";
import { SupplierPicker } from "./supplier-picker";

const STATUSES = ["draft", "shipped", "cancelled"] as const;

/** Goods sent back to suppliers. A return starts on its order's page. */
export function ReturnsTab({
  workspaceId,
  search,
  onSearchChange,
}: ModuleTabProps) {
  const { t } = useTranslation();
  const { canReadSuppliers } = useWorkspacePermission();
  const labels = useReturnStatusLabels();
  const [text, setText] = useSearchText(search.q, (q) => onSearchChange({ q }));
  const status = STATUSES.find((known) => known === search.status);
  const returns = useSupplierReturns(workspaceId, {
    q: search.q,
    status,
    supplierId: search.supplierId,
  });
  return (
    <>
      <ListToolbar>
        <ToolbarSearch
          value={text}
          onChange={setText}
          label={t("purchasing:returns.search")}
        />
        <OptionSelect
          size="sm"
          label={t("purchasing:returns.filterStatus")}
          value={status ?? null}
          noneLabel={t("purchasing:returns.allStatuses")}
          options={STATUSES.map((value) => ({ value, label: labels[value] }))}
          onChange={(next) => onSearchChange({ status: next ?? "" })}
        />
        {canReadSuppliers() && (
          <SupplierPicker
            size="sm"
            className={FILTER_SELECT}
            workspaceId={workspaceId}
            label={t("purchasing:orders.fields.supplier")}
            noneLabel={t("purchasing:orders.list.anySupplier")}
            value={search.supplierId ?? null}
            onChange={(supplierId) =>
              onSearchChange({ supplierId: supplierId ?? "" })
            }
          />
        )}
      </ListToolbar>
      <PagedList
        query={returns}
        rows={(page) => page.returns}
        label={t("purchasing:tabs.returns")}
        row={(row) => (
          <ReturnRow key={row.id} workspaceId={workspaceId} row={row} />
        )}
        filtered={Boolean(search.q || status || search.supplierId)}
        onClear={() => {
          setText("");
          onSearchChange({ q: "", status: "", supplierId: "" });
        }}
        empty={
          <EmptyState
            icon={<PackageX aria-hidden />}
            title={t("purchasing:returns.emptyTitle")}
            description={t("purchasing:returns.emptyDescription")}
          />
        }
      />
    </>
  );
}

function ReturnRow({
  workspaceId,
  row,
}: {
  workspaceId: string;
  row: SupplierReturnSummary;
}) {
  const { t, i18n } = useTranslation();
  return (
    <li>
      <ListRowLink
        link={
          <Link
            to="/dashboard/workspace/$workspaceId/purchasing/returns/$returnId"
            params={{ workspaceId, returnId: row.id }}
          />
        }
        number={row.number}
        title={row.supplierName}
        muted={row.status === "cancelled"}
        meta={
          <>
            <MetaLine
              className="max-sm:order-1"
              parts={[
                row.purchaseOrderNumber,
                t("purchasing:returns.lineCount", { count: row.lineCount }),
                formatDateMedium(row.shippedAt ?? row.createdAt, i18n.language),
              ]}
            />
            <ReturnStatusBadge status={row.status} />
          </>
        }
      />
    </li>
  );
}

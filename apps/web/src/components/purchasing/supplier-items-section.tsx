import { FileUp, Plus } from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  LoadError,
  RecordSection,
  SectionEmpty,
  SectionList,
  ToolbarSearch,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import type {
  SupplierDetail,
  SupplierItem,
} from "@/fetchers/purchasing/suppliers";
import { usePurchasingSettings } from "@/hooks/queries/purchasing/use-purchase-requests";
import {
  useItemSuppliers,
  useSupplierItems,
} from "@/hooks/queries/purchasing/use-suppliers";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { ImportSupplierItemsDialog } from "./import-supplier-items-dialog";
import type { PurchaseItem } from "./purchase-item-picker";
import { SupplierItemDialog } from "./supplier-item-dialog";
import { SupplierItemRow } from "./supplier-item-row";
import { SupplierPricesDialog } from "./supplier-prices-dialog";

/** A search box is worth it from here on. */
const SEARCH_FROM = 10;

function RowsLoading() {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={t("purchasing:suppliers.picker.loading")}
      className="space-y-2"
    >
      <Skeleton className="h-14 w-full" />
      <Skeleton className="h-14 w-full" />
    </div>
  );
}

function HiddenPricesNote() {
  const { t } = useTranslation();
  return (
    <p className="text-muted-foreground text-xs">
      {t("purchasing:orders.price.hiddenHint")}
    </p>
  );
}

/**
 * Adds an entry, then asks for its price at once: without one the supplier
 * can't be compared. Someone who can't see prices only adds the entry.
 */
function AddSupplierItem({
  workspaceId,
  supplier,
  item,
  pricesHidden,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  supplier?: { id: string; name: string };
  item?: PurchaseItem;
  pricesHidden: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [added, setAdded] = useState<SupplierItem | null>(null);
  const [pricing, setPricing] = useState(false);
  return (
    <>
      <SupplierItemDialog
        workspaceId={workspaceId}
        supplier={supplier}
        item={item}
        open={open}
        onOpenChange={onOpenChange}
        onAdded={(link) => {
          if (pricesHidden) return;
          setAdded(link);
          setPricing(true);
        }}
      />
      {added && (
        <SupplierPricesDialog
          key={added.id}
          workspaceId={workspaceId}
          link={added}
          open={pricing}
          onOpenChange={setPricing}
        />
      )}
    </>
  );
}

/** What a supplier sells, with its price breaks. */
export function SupplierItemsSection({
  workspaceId,
  supplier,
  canEdit,
}: {
  workspaceId: string;
  supplier: SupplierDetail;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const q = useDeferredValue(search.trim());
  const items = useSupplierItems(workspaceId, supplier.id, q);
  const rows = items.data?.pages.flatMap((page) => page.items) ?? [];
  const pricesHidden = items.data?.pages[0]?.pricesHidden ?? true;
  // Adding and importing items also need item:read on the server.
  const { canReadItems } = useWorkspacePermission();
  const canAdd = canEdit && canReadItems();

  return (
    <RecordSection
      id={`supplier-items-${supplier.id}`}
      title={t("purchasing:suppliers.items.title")}
      actions={
        canAdd && (
          <>
            {/* A price list is for people who see prices. */}
            {!pricesHidden && (
              <Button
                variant="ghost"
                size="xs"
                className="gap-1"
                onClick={() => setImporting(true)}
              >
                <FileUp aria-hidden className="size-3" />
                {t("purchasing:suppliers.items.import.action")}
              </Button>
            )}
            <Button
              variant="ghost"
              size="xs"
              className="gap-1"
              onClick={() => setAdding(true)}
            >
              <Plus aria-hidden className="size-3" />
              {t("purchasing:suppliers.items.addAction")}
            </Button>
          </>
        )
      }
    >
      {supplier.itemCount > SEARCH_FROM && (
        <ToolbarSearch
          value={search}
          onChange={setSearch}
          label={t("purchasing:suppliers.items.search")}
        />
      )}
      {items.isPending ? (
        <RowsLoading />
      ) : items.isError ? (
        <LoadError onRetry={() => void items.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>
          {q
            ? t("purchasing:suppliers.items.noItemMatch")
            : t("purchasing:suppliers.items.empty")}
        </SectionEmpty>
      ) : (
        <>
          {pricesHidden && <HiddenPricesNote />}
          <SectionList>
            {rows.map((link) => (
              <SupplierItemRow
                key={link.id}
                workspaceId={workspaceId}
                link={link}
                about="item"
                canEdit={canEdit}
                pricesHidden={pricesHidden}
              />
            ))}
          </SectionList>
          {items.hasNextPage && (
            <Button
              variant="outline"
              size="sm"
              className="self-start"
              loading={items.isFetchingNextPage}
              onClick={() => void items.fetchNextPage()}
            >
              {t("purchasing:suppliers.list.more")}
            </Button>
          )}
        </>
      )}
      {canAdd && (
        <AddSupplierItem
          workspaceId={workspaceId}
          supplier={supplier}
          pricesHidden={pricesHidden}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
      {canAdd && !pricesHidden && (
        <ImportSupplierItemsDialog
          workspaceId={workspaceId}
          supplier={supplier}
          open={importing}
          onOpenChange={setImporting}
        />
      )}
    </RecordSection>
  );
}

/** Who sells an item, with their price breaks: the item page's section. */
export function ItemSuppliersList({
  workspaceId,
  item,
  canEdit,
}: {
  workspaceId: string;
  item: PurchaseItem;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const suppliers = useItemSuppliers(workspaceId, item.id);
  const settings = usePurchasingSettings(workspaceId);
  const rows = suppliers.data?.items ?? [];
  const pricesHidden = suppliers.data?.pricesHidden ?? true;

  return (
    <RecordSection
      id={`item-suppliers-${item.id}`}
      title={t("purchasing:tabs.suppliers")}
      actions={
        canEdit && (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setAdding(true)}
          >
            <Plus aria-hidden className="size-3" />
            {t("purchasing:suppliers.items.addSupplier")}
          </Button>
        )
      }
    >
      {suppliers.isPending ? (
        <RowsLoading />
      ) : suppliers.isError ? (
        <LoadError onRetry={() => void suppliers.refetch()} />
      ) : rows.length === 0 ? (
        <SectionEmpty>
          {t("purchasing:suppliers.items.noSuppliers")}
        </SectionEmpty>
      ) : (
        <>
          {pricesHidden && <HiddenPricesNote />}
          <SectionList>
            {rows.map((link) => (
              <SupplierItemRow
                key={link.id}
                workspaceId={workspaceId}
                link={link}
                about="supplier"
                approvalRequired={
                  settings.data?.requireApprovedSupplier ?? false
                }
                canEdit={canEdit}
                pricesHidden={pricesHidden}
              />
            ))}
          </SectionList>
        </>
      )}
      {canEdit && (
        <AddSupplierItem
          workspaceId={workspaceId}
          item={item}
          pricesHidden={pricesHidden}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
    </RecordSection>
  );
}

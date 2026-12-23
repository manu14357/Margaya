import { Link } from "@tanstack/react-router";
import { Pencil } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemPartNumbers } from "@/components/customers/customer-part-numbers";
import {
  LoadError,
  RecordSection,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import type { PurchaseItem } from "@/components/purchasing/purchase-item-picker";
import { TEXT_LINK } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { usePriceListMutations } from "@/hooks/mutations/customers/use-price-list-mutations";
import { useItemPrices } from "@/hooks/queries/customers/use-price-lists";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { PriceBreaksDialog } from "./price-breaks-dialog";
import { PriceBreaks, PriceListMarks } from "./price-list-ui";

/**
 * "Sales" on the item page: its sale price, the price lists that price it
 * and what customers call it. Nothing while Sales and Service are off.
 */
export function ItemSalesSection({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: PurchaseItem;
}) {
  const { t } = useTranslation();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const {
    canReadCustomers,
    canUpdateCustomers,
    canReadSalesPrices,
    canUpdateSalesPrices,
  } = useWorkspacePermission();
  const sales = isEnabled("sales");
  if ((!sales && !isEnabled("service")) || !canReadCustomers()) return null;
  const canEdit = canUpdateCustomers();
  return (
    <RecordSection
      id={`item-sales-${item.id}`}
      title={t("sales:prices.item.title")}
    >
      {canReadSalesPrices() && (
        <ItemSalePrices
          workspaceId={workspaceId}
          item={item}
          canEdit={canUpdateSalesPrices()}
          linkLists={sales}
        />
      )}
      <ItemPartNumbers
        workspaceId={workspaceId}
        item={item}
        app={sales ? "sales" : "service"}
        canEdit={canEdit}
      />
    </RecordSection>
  );
}

function ItemSalePrices({
  workspaceId,
  item,
  canEdit,
  linkLists,
}: {
  workspaceId: string;
  item: PurchaseItem;
  canEdit: boolean;
  /** The price list pages are in Sales. */
  linkLists: boolean;
}) {
  const { t } = useTranslation();
  const prices = useItemPrices(workspaceId, item.id);
  const { setSalePrice } = usePriceListMutations(workspaceId);
  const [editing, setEditing] = useState(false);

  if (prices.isPending) {
    return (
      <div role="status" aria-label={t("sales:prices.item.loading")}>
        <Skeleton className="h-11 w-full" />
      </div>
    );
  }
  if (prices.isError) {
    return <LoadError onRetry={() => void prices.refetch()} />;
  }
  const { currency, priceLists } = prices.data;
  // The item's own price: the standard list of the company's currency.
  const own = priceLists.find(
    (list) => list.isDefault && list.currency === currency,
  );
  const others = priceLists.filter((list) => list !== own);
  const change = t("sales:prices.item.change");

  return (
    <div className="space-y-2">
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <h3 className="text-muted-foreground text-xs">
          {t("sales:prices.item.salePrice")}
        </h3>
        {canEdit && (
          <Button
            variant="ghost"
            size="xs"
            className="gap-1"
            onClick={() => setEditing(true)}
          >
            <Pencil aria-hidden className="size-3" />
            {own ? change : t("sales:prices.item.set")}
          </Button>
        )}
      </div>
      {own ? (
        <p className="rounded-md border border-border bg-card px-3 py-2 font-medium text-sm">
          <PriceBreaks breaks={own.breaks} currency={own.currency} />
        </p>
      ) : (
        <SectionEmpty>{t("sales:prices.item.none")}</SectionEmpty>
      )}
      {others.length > 0 && (
        <SectionList>
          {others.map((list) => (
            <li
              key={list.id}
              className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-3 py-2 text-sm"
            >
              <span className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-1.5 break-words">
                {linkLists ? (
                  <Link
                    to="/dashboard/workspace/$workspaceId/sales/price-lists/$priceListId"
                    params={{ workspaceId, priceListId: list.id }}
                    className={TEXT_LINK}
                  >
                    {list.name}
                  </Link>
                ) : (
                  list.name
                )}
                <PriceListMarks list={list} />
              </span>
              <span className="min-w-0 flex-1 basis-40 font-medium">
                <PriceBreaks breaks={list.breaks} currency={list.currency} />
              </span>
            </li>
          ))}
        </SectionList>
      )}
      {canEdit && (
        <PriceBreaksDialog
          title={t("sales:prices.item.dialogTitle", { item: item.name })}
          description={t("sales:prices.item.dialogHint", {
            unit: item.unit.code,
          })}
          currency={currency}
          unitCode={item.unit.code}
          breaks={own?.breaks ?? []}
          open={editing}
          onOpenChange={setEditing}
          onSave={(breaks) =>
            setSalePrice.mutateAsync({
              itemId: item.id,
              input: { currency, breaks },
            })
          }
        />
      )}
    </div>
  );
}

import { Link, useNavigate } from "@tanstack/react-router";
import { EyeOff, Plus, Tags } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PageActions } from "@/components/common/page-actions";
import {
  EmptyState,
  HeaderAction,
  ListRowLink,
  ListRows,
  LoadError,
  MetaLine,
  RowsSkeleton,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
import type { PriceListSummary } from "@/fetchers/customers/price-lists";
import { usePriceLists } from "@/hooks/queries/customers/use-price-lists";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import type { ModuleTabProps } from "@/lib/module-search";
import { PriceListDialog, PriceListMarks, useValidity } from "./price-list-ui";
import { PricingRulesSection } from "./pricing-rules-section";

/** Sales → Prices: the standard list of each currency first, then the rest. */
export function PricesTab({ workspaceId }: ModuleTabProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { canReadSalesPrices, canUpdateSalesPrices } = useWorkspacePermission();
  const lists = usePriceLists(workspaceId);
  const [adding, setAdding] = useState(false);
  const canEdit = canUpdateSalesPrices();

  if (!canReadSalesPrices()) {
    return (
      <EmptyState
        icon={<EyeOff aria-hidden />}
        title={t("sales:prices.noAccessTitle")}
        description={t("sales:prices.hiddenHint")}
      />
    );
  }
  const rows = lists.data?.priceLists ?? [];
  return (
    <>
      <PageActions>
        {canEdit && (
          <HeaderAction
            icon={Plus}
            label={t("sales:prices.new")}
            onClick={() => setAdding(true)}
          />
        )}
      </PageActions>
      {lists.isPending ? (
        <RowsSkeleton />
      ) : lists.isError ? (
        <LoadError onRetry={() => void lists.refetch()} />
      ) : rows.length === 0 ? (
        <EmptyState
          icon={<Tags aria-hidden />}
          title={t("sales:prices.emptyTitle")}
          description={t("sales:prices.emptyDescription")}
          action={
            canEdit ? (
              <Button size="sm" onClick={() => setAdding(true)}>
                <Plus aria-hidden />
                {t("sales:prices.new")}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ListRows label={t("sales:tabs.prices")}>
          {rows.map((list) => (
            <li key={list.id}>
              <PriceListRow workspaceId={workspaceId} list={list} />
            </li>
          ))}
        </ListRows>
      )}
      <PricingRulesSection workspaceId={workspaceId} />
      {canEdit && (
        <PriceListDialog
          workspaceId={workspaceId}
          open={adding}
          onOpenChange={setAdding}
          onSaved={(priceListId) =>
            void navigate({
              to: "/dashboard/workspace/$workspaceId/sales/price-lists/$priceListId",
              params: { workspaceId, priceListId },
            })
          }
        />
      )}
    </>
  );
}

function PriceListRow({
  workspaceId,
  list,
}: {
  workspaceId: string;
  list: PriceListSummary;
}) {
  const { t } = useTranslation();
  const validity = useValidity();
  return (
    <ListRowLink
      link={
        <Link
          to="/dashboard/workspace/$workspaceId/sales/price-lists/$priceListId"
          params={{ workspaceId, priceListId: list.id }}
        />
      }
      title={list.name}
      muted={!list.active}
      meta={
        <>
          <MetaLine
            className="max-sm:order-1"
            parts={[
              list.customerType &&
                t("sales:prices.forType", { type: list.customerType }),
              list.customerCount > 0 &&
                t("sales:prices.customers", { count: list.customerCount }),
              validity(list),
              t("sales:prices.items", { count: list.itemCount }),
              list.currency,
            ]}
          />
          <PriceListMarks list={list} />
        </>
      }
    />
  );
}

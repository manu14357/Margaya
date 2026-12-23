import type { UseQueryResult } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";
import { LoadError } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import type { SupplierPriceChanges } from "@/fetchers/purchasing/rfqs";
import { Money } from "./price";
import { FormDialog } from "./quote-forms";

// Before a quote's or an order's prices go to the supplier's items: every
// price break and lead time that changes, old and new, and only then
// "Apply changes".

type Change = SupplierPriceChanges["changes"][number];

export function PriceChangesDialog({
  open,
  onOpenChange,
  preview,
  pending,
  error,
  onApply,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preview: UseQueryResult<SupplierPriceChanges>;
  pending: boolean;
  error: string | null;
  onApply: () => void;
}) {
  const { t } = useTranslation();
  const changes = preview.data?.changes ?? [];
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("purchasing:priceUpdates.title")}
      description={t("purchasing:priceUpdates.description")}
      submitLabel={t("purchasing:priceUpdates.apply")}
      submitDisabled={!preview.data || changes.length === 0}
      pending={pending}
      error={error}
      onSubmit={onApply}
      className="sm:max-w-2xl"
    >
      {preview.isPending ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
        </div>
      ) : preview.isError ? (
        <LoadError onRetry={() => void preview.refetch()} />
      ) : changes.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("purchasing:priceUpdates.none")}
        </p>
      ) : (
        <ul className="max-h-[50vh] divide-y overflow-y-auto rounded-md border">
          {changes.map((change) => (
            <PriceChangeRow
              key={`${change.itemId}-${change.currency}-${change.minQuantity}`}
              change={change}
            />
          ))}
        </ul>
      )}
    </FormDialog>
  );
}

export function PriceChangeRow({ change }: { change: Change }) {
  const { t } = useTranslation();
  return (
    <li className="flex flex-col gap-1 px-3 py-2 text-sm sm:flex-row sm:items-center sm:gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate font-medium">{change.itemNumber}</span>
          {change.newItem && (
            <Badge variant="outline">
              {t("purchasing:priceUpdates.newItem")}
            </Badge>
          )}
        </div>
        <div className="truncate text-muted-foreground text-xs">
          {change.itemName}
          {" · "}
          {t("purchasing:priceUpdates.fromQuantity", {
            quantity: change.minQuantity,
          })}
        </div>
      </div>
      <div className="flex items-center gap-2 tabular-nums">
        {change.currentPrice === null ? (
          <span className="text-muted-foreground">
            {t("purchasing:priceUpdates.newBreak")}
          </span>
        ) : (
          <Money
            value={change.currentPrice}
            currency={change.currency}
            decimals={6}
            className="text-muted-foreground line-through"
          />
        )}
        <ArrowRight className="size-3.5 text-muted-foreground" aria-hidden />
        <Money
          value={change.newPrice}
          currency={change.currency}
          decimals={6}
        />
      </div>
      {change.newLeadTimeDays !== null && (
        <div className="text-muted-foreground text-xs sm:w-40 sm:text-right">
          {t("purchasing:priceUpdates.leadTime", {
            from:
              change.currentLeadTimeDays ?? t("purchasing:priceUpdates.unset"),
            to: change.newLeadTimeDays,
          })}
        </div>
      )}
    </li>
  );
}

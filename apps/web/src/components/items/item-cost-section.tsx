import { Lock, Pencil } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { isQuantity } from "@/components/inventory/quantity";
import {
  errorText,
  LoadError,
  RecordSection,
  SectionEmpty,
} from "@/components/maintenance/maintenance-common";
import { Money, PriceInput } from "@/components/purchasing/price";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import type { ItemCost } from "@/fetchers/item/item-cost";
import {
  useClearItemCost,
  useItemCost,
  useSetItemCost,
} from "@/hooks/queries/item/use-item-cost";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { formatDateMedium } from "@/lib/format";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

/**
 * What one unit of the item costs: filled in by purchases, or set and locked
 * by hand. Only on the Cost tab, which takes cost:read.
 */
export function ItemCostSection({
  workspaceId,
  itemId,
}: {
  workspaceId: string;
  itemId: string;
}) {
  const { t, i18n } = useTranslation();
  const { canReadCosts, canRunItemCostRollups } = useWorkspacePermission();
  const query = useItemCost(workspaceId, itemId);
  const [editing, setEditing] = useState(false);
  const canEdit = canRunItemCostRollups();
  if (!canReadCosts()) return null;
  const cost = query.data?.cost ?? null;

  const source = (saved: NonNullable<ItemCost["cost"]>) => {
    if (saved.source === "purchase") {
      return saved.order
        ? t("itemCost:fromPurchase", { order: saved.order.number })
        : t("itemCost:fromAnyPurchase");
    }
    if (saved.source === "production") {
      return saved.workOrder
        ? t("itemCost:fromProduction", { order: saved.workOrder.number })
        : t("itemCost:fromAnyProduction");
    }
    return saved.updatedByName
      ? t("itemCost:manual", { name: saved.updatedByName })
      : t("itemCost:manualUnknown");
  };

  return (
    <RecordSection
      id="item-cost-heading"
      title={t("itemCost:title")}
      actions={
        canEdit &&
        query.data && (
          <Button variant="ghost" size="xs" onClick={() => setEditing(true)}>
            <Pencil aria-hidden />
            {cost ? t("itemCost:edit") : t("itemCost:set")}
          </Button>
        )
      }
    >
      {query.isPending ? (
        <Skeleton className="h-16 w-full" />
      ) : query.isError ? (
        <LoadError onRetry={() => void query.refetch()} />
      ) : !cost ? (
        <SectionEmpty>
          {canEdit ? t("itemCost:none") : t("itemCost:noneReadOnly")}
        </SectionEmpty>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 rounded-lg border border-border bg-card px-4 py-3">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <Money
              value={cost.unitCost}
              currency={cost.currency}
              // Six only where they tell something: a screw, not a pump.
              decimals={Number(cost.unitCost) >= 1 ? 4 : 6}
              className="font-semibold text-lg"
            />
            <span className="text-muted-foreground text-sm">
              {t("itemCost:perUnit", { unit: query.data.unitCode })}
            </span>
            {cost.locked && (
              <Badge variant="outline" title={t("itemCost:lockedHint")}>
                <Lock aria-hidden />
                {t("itemCost:locked")}
              </Badge>
            )}
          </p>
          <p className="text-muted-foreground text-xs">
            {[
              source(cost),
              t("itemCost:updated", {
                date: formatDateMedium(cost.updatedAt, i18n.language),
              }),
              cost.locked
                ? t("itemCost:lockedHint")
                : t("itemCost:unlockedHint"),
            ].join(" · ")}
          </p>
        </div>
      )}
      {canEdit && query.data && (
        <CostDialog
          workspaceId={workspaceId}
          itemId={itemId}
          data={query.data}
          open={editing}
          onOpenChange={setEditing}
        />
      )}
    </RecordSection>
  );
}

function CostDialog({
  workspaceId,
  itemId,
  data,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  itemId: string;
  data: ItemCost;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const save = useSetItemCost(workspaceId, itemId);
  const clear = useClearItemCost(workspaceId, itemId);
  const [amount, setAmount] = useState("");
  const [locked, setLocked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: refilled when the dialog opens, not when the cost refetches under it
  useEffect(() => {
    if (!open) return;
    const saved = data.cost?.unitCost ?? "";
    setAmount(saved.includes(".") ? saved.replace(/\.?0+$/, "") : saved);
    setLocked(data.cost?.locked ?? false);
    setError(null);
  }, [open]);

  const fail = (caught: unknown) =>
    setError(errorText(caught, t("itemCost:failed")));
  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    const unitCost = typedDecimal(amount);
    if (!isQuantity(unitCost, true)) {
      setError(t("itemCost:invalid"));
      return;
    }
    setError(null);
    save.mutate(
      { unitCost, locked },
      {
        onSuccess: () => {
          toast.success(t("itemCost:saved"));
          onOpenChange(false);
        },
        onError: fail,
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("itemCost:dialogTitle")}</DialogTitle>
            <DialogDescription>
              {t("itemCost:dialogDescription", {
                unit: data.unitCode,
                currency: data.currency,
              })}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-amount`}>{t("itemCost:unitCost")}</Label>
              <PriceInput
                id={`${id}-amount`}
                value={amount}
                currency={data.currency}
                invalid={error !== null}
                onChange={setAmount}
              />
            </div>
            <label
              htmlFor={`${id}-lock`}
              className="flex items-start gap-2 text-sm"
            >
              <Checkbox
                id={`${id}-lock`}
                className="mt-0.5"
                checked={locked}
                onCheckedChange={(checked) => setLocked(checked === true)}
              />
              {t("itemCost:lock")}
            </label>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            {data.cost && (
              <Button
                type="button"
                variant="ghost"
                className="sm:me-auto"
                loading={clear.isPending}
                onClick={() =>
                  clear.mutate(undefined, {
                    onSuccess: () => {
                      toast.success(t("itemCost:cleared"));
                      onOpenChange(false);
                    },
                    onError: fail,
                  })
                }
              >
                {t("itemCost:clear")}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("itemCost:cancel")}
            </Button>
            <Button
              type="submit"
              loading={save.isPending}
              disabled={!amount.trim()}
            >
              {t("itemCost:save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

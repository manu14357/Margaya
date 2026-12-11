import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  errorText,
  OptionSelect,
} from "@/components/maintenance/maintenance-common";
import { Button } from "@/components/ui/button";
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
import type {
  BulkUpdateItemsInput,
  ItemSupply,
  ItemTracking,
} from "@/fetchers/item/item";
import { useBulkUpdateItems } from "@/hooks/mutations/item/use-item-mutations";
import { useItemCategories } from "@/hooks/queries/item/use-items";
import { toast } from "@/lib/toast";
import {
  ITEM_SUPPLIES,
  useItemLabels,
  useOfferedTrackings,
} from "./item-labels";
import { useDescribeItemProblem } from "./item-problems";

// "Keep" leaves a field as each item has it; "none" clears the category.
const KEEP = "__keep";
const NO_CATEGORY = "__none";

/** Changes the category, supply, tracking or active flag of chosen items. */
export function BulkUpdateDialog({
  workspaceId,
  items,
  open,
  onOpenChange,
  onDone,
}: {
  workspaceId: string;
  items: readonly { id: string }[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const describe = useDescribeItemProblem();
  const ids = {
    category: useId(),
    supply: useId(),
    tracking: useId(),
    active: useId(),
  };
  const trackings = useOfferedTrackings(workspaceId);
  const categories = useItemCategories(workspaceId, false, open);
  const bulk = useBulkUpdateItems(workspaceId);
  const preflight = usePreflight<{ updated: number }>();
  const [category, setCategory] = useState(KEEP);
  const [supply, setSupply] = useState(KEEP);
  const [tracking, setTracking] = useState(KEEP);
  const [active, setActive] = useState(KEEP);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCategory(KEEP);
      setSupply(KEEP);
      setTracking(KEEP);
      setActive(KEEP);
      setError(null);
    }
  }, [open]);

  const keep = { value: KEEP, label: t("items:bulk.keep") };
  const body: Omit<BulkUpdateItemsInput, "itemIds" | "acknowledgedWarnings"> = {
    ...(category !== KEEP
      ? { categoryId: category === NO_CATEGORY ? null : category }
      : {}),
    ...(supply !== KEEP ? { supply: supply as ItemSupply } : {}),
    ...(tracking !== KEEP ? { tracking: tracking as ItemTracking } : {}),
    ...(active !== KEEP ? { active: active === "active" } : {}),
  };
  const nothing = Object.keys(body).length === 0;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    try {
      const result = await preflight.run((acknowledgedWarnings) =>
        bulk.mutateAsync({
          itemIds: items.map((item) => item.id),
          ...body,
          acknowledgedWarnings,
        }),
      );
      if (!result) return;
      toast.success(t("items:bulk.done", { count: result.updated }));
      onOpenChange(false);
      onDone?.();
    } catch (caught) {
      setError(errorText(caught, t("items:toast.saveError")));
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-md">
          <form onSubmit={submit} className="contents">
            <DialogHeader>
              <DialogTitle>{t("items:bulk.title")}</DialogTitle>
              <DialogDescription>
                {t("items:bulk.description", { count: items.length })}
              </DialogDescription>
            </DialogHeader>
            <DialogPanel className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor={ids.category}>
                  {t("items:fields.category")}
                </Label>
                <OptionSelect
                  id={ids.category}
                  value={category}
                  onChange={(value) => setCategory(value ?? KEEP)}
                  options={[
                    keep,
                    { value: NO_CATEGORY, label: t("items:fields.noCategory") },
                    ...(categories.data?.categories ?? []).map((entry) => ({
                      value: entry.id,
                      label: entry.name,
                    })),
                  ]}
                />
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor={ids.supply}>{t("items:fields.supply")}</Label>
                  <OptionSelect
                    id={ids.supply}
                    value={supply}
                    onChange={(value) => setSupply(value ?? KEEP)}
                    options={[
                      keep,
                      ...ITEM_SUPPLIES.map((value) => ({
                        value,
                        label: labels.supply[value],
                      })),
                    ]}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor={ids.tracking}>
                    {t("items:fields.tracking")}
                  </Label>
                  <OptionSelect
                    id={ids.tracking}
                    value={tracking}
                    onChange={(value) => setTracking(value ?? KEEP)}
                    options={[
                      keep,
                      ...trackings.map((value) => ({
                        value,
                        label: labels.tracking[value],
                      })),
                    ]}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.active}>{t("items:fields.active")}</Label>
                <OptionSelect
                  id={ids.active}
                  value={active}
                  onChange={(value) => setActive(value ?? KEEP)}
                  options={[
                    keep,
                    { value: "active", label: t("items:bulk.makeActive") },
                    { value: "inactive", label: t("items:bulk.makeInactive") },
                  ]}
                />
              </div>
              {error && (
                <p role="alert" className="text-destructive-foreground text-sm">
                  {error}
                </p>
              )}
            </DialogPanel>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
              >
                {t("items:actions.cancel")}
              </Button>
              <Button
                type="submit"
                loading={bulk.isPending}
                disabled={nothing || items.length === 0}
              >
                {t("items:bulk.apply", { count: items.length })}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </>
  );
}

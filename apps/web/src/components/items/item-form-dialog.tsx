import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { ItemKind, ItemSupply, ItemTracking } from "@/fetchers/item/item";
import { useCreateItem } from "@/hooks/mutations/item/use-item-mutations";
import {
  useItemCategories,
  useItemSettings,
} from "@/hooks/queries/item/use-items";
import { useUnits } from "@/hooks/queries/unit/use-units";
import { toast } from "@/lib/toast";
import { unitDisplayName } from "@/lib/workspace-apps";
import {
  ITEM_KINDS,
  ITEM_SUPPLIES,
  useItemLabels,
  useOfferedTrackings,
} from "./item-labels";

type Props = {
  workspaceId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: (itemId: string) => void;
};

type Draft = {
  number: string;
  kind: ItemKind;
  name: string;
  description: string;
  unitId: string | null;
  supply: ItemSupply;
  tracking: ItemTracking;
  categoryId: string | null;
  externalRef: string;
  externalUrl: string;
};

const EMPTY: Draft = {
  number: "",
  kind: "part",
  name: "",
  description: "",
  unitId: null,
  supply: "buy",
  tracking: "none",
  categoryId: null,
  externalRef: "",
  externalUrl: "",
};

const orNull = (value: string) => (value.trim() ? value.trim() : null);

/** Creates an item. An existing one is changed in place on its page. */
export function ItemFormDialog({
  workspaceId,
  open,
  onOpenChange,
  onSaved,
}: Props) {
  const { t } = useTranslation();
  const labels = useItemLabels();
  const ids = {
    number: useId(),
    kind: useId(),
    name: useId(),
    description: useId(),
    unit: useId(),
    supply: useId(),
    tracking: useId(),
    category: useId(),
    externalRef: useId(),
    externalUrl: useId(),
  };
  const settings = useItemSettings(workspaceId, open);
  const categories = useItemCategories(workspaceId, false, open);
  const units = useUnits(open ? workspaceId : undefined);
  const trackings = useOfferedTrackings(workspaceId);
  const create = useCreateItem(workspaceId);
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(EMPTY);
      setError(null);
    }
  }, [open]);

  const manual = settings.data?.numberMode === "manual";
  const categoryList = categories.data?.categories ?? [];
  const unitList = (units.data?.units ?? []).filter((unit) => unit.active);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  // A new item takes its category's defaults; what was typed stays.
  const chooseCategory = (categoryId: string | null) => {
    const category = categoryList.find((entry) => entry.id === categoryId);
    setDraft((current) => ({
      ...current,
      categoryId,
      ...(category
        ? {
            ...(category.defaultKind ? { kind: category.defaultKind } : {}),
            ...(category.defaultSupply
              ? { supply: category.defaultSupply }
              : {}),
            ...(category.defaultTracking
              ? {
                  // Batch and serial are counted by quantity without Lots.
                  tracking: trackings.includes(category.defaultTracking)
                    ? category.defaultTracking
                    : "quantity",
                }
              : {}),
            ...(category.defaultUnitId
              ? { unitId: category.defaultUnitId }
              : {}),
          }
        : {}),
    }));
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    if (!draft.name.trim()) return;
    try {
      const created = await create.mutateAsync({
        ...(draft.number.trim() ? { number: draft.number.trim() } : {}),
        kind: draft.kind,
        name: draft.name.trim(),
        ...(orNull(draft.description)
          ? { description: orNull(draft.description) }
          : {}),
        ...(draft.unitId ? { unitId: draft.unitId } : {}),
        supply: draft.supply,
        tracking: draft.tracking,
        categoryId: draft.categoryId,
        ...(orNull(draft.externalRef)
          ? { externalRef: orNull(draft.externalRef) }
          : {}),
        ...(orNull(draft.externalUrl)
          ? { externalUrl: orNull(draft.externalUrl) }
          : {}),
      });
      toast.success(t("items:toast.created", { number: created.number }));
      onOpenChange(false);
      onSaved?.(created.id);
    } catch (caught) {
      setError(errorText(caught, t("items:toast.saveError")));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>{t("items:form.newTitle")}</DialogTitle>
            <DialogDescription>
              {t("items:form.newDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.number}>{t("items:fields.number")}</Label>
                <Input
                  id={ids.number}
                  value={draft.number}
                  maxLength={64}
                  required={manual}
                  autoComplete="off"
                  placeholder={manual ? undefined : t("items:form.numberAuto")}
                  onChange={(event) => set("number", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.kind}>{t("items:fields.kind")}</Label>
                <OptionSelect
                  id={ids.kind}
                  value={draft.kind}
                  onChange={(value) =>
                    set("kind", (value ?? "part") as ItemKind)
                  }
                  options={ITEM_KINDS.map((kind) => ({
                    value: kind,
                    label: labels.kind[kind],
                  }))}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.name}>{t("items:fields.name")}</Label>
              <Input
                id={ids.name}
                value={draft.name}
                maxLength={200}
                required
                onChange={(event) => set("name", event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.category}>{t("items:fields.category")}</Label>
              <OptionSelect
                id={ids.category}
                value={draft.categoryId}
                noneLabel={t("items:fields.noCategory")}
                onChange={chooseCategory}
                options={categoryList.map((category) => ({
                  value: category.id,
                  label: category.name,
                }))}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor={ids.unit}>{t("items:fields.unit")}</Label>
                <OptionSelect
                  id={ids.unit}
                  value={draft.unitId}
                  noneLabel={t("items:form.unitDefault")}
                  onChange={(value) => set("unitId", value)}
                  options={unitList.map((unit) => ({
                    value: unit.id,
                    label: `${unit.code} · ${unitDisplayName(unit, t)}`,
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.supply}>{t("items:fields.supply")}</Label>
                <OptionSelect
                  id={ids.supply}
                  value={draft.supply}
                  onChange={(value) =>
                    set("supply", (value ?? "buy") as ItemSupply)
                  }
                  options={ITEM_SUPPLIES.map((supply) => ({
                    value: supply,
                    label: labels.supply[supply],
                  }))}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.tracking}>
                  {t("items:fields.tracking")}
                </Label>
                <OptionSelect
                  id={ids.tracking}
                  value={draft.tracking}
                  onChange={(value) =>
                    set("tracking", (value ?? "none") as ItemTracking)
                  }
                  options={trackings.map((tracking) => ({
                    value: tracking,
                    label: labels.tracking[tracking],
                  }))}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={ids.description}>
                {t("items:fields.description")}
              </Label>
              <Textarea
                id={ids.description}
                value={draft.description}
                maxLength={10000}
                rows={3}
                onChange={(event) => set("description", event.target.value)}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor={ids.externalRef}>
                  {t("items:fields.externalRef")}
                </Label>
                <Input
                  id={ids.externalRef}
                  value={draft.externalRef}
                  maxLength={200}
                  onChange={(event) => set("externalRef", event.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor={ids.externalUrl}>
                  {t("items:fields.externalUrl")}
                </Label>
                <Input
                  id={ids.externalUrl}
                  type="url"
                  inputMode="url"
                  value={draft.externalUrl}
                  maxLength={2000}
                  placeholder="https://"
                  onChange={(event) => set("externalUrl", event.target.value)}
                />
              </div>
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
              loading={create.isPending}
              disabled={!draft.name.trim() || (manual && !draft.number.trim())}
            >
              {t("items:form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

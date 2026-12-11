import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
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
import type { StorageRule } from "@/fetchers/inventory/documents";
import { useInventorySettingsActions } from "@/hooks/mutations/inventory/use-document-mutations";
import { useItemCategories } from "@/hooks/queries/item/use-items";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { inventoryErrorText } from "./count-errors";
import { FormField } from "./document-fields";
import { StockItemPicker } from "./pickers";

const typesOf = (text: string) => [
  ...new Set(
    text
      .split(",")
      .map((type) => type.trim())
      .filter(Boolean),
  ),
];

/** "Items of this category need a location of one of these types." */
export function StorageRuleDialog({
  workspaceId,
  rule,
  storageTypes,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  /** Null: a new rule. */
  rule: StorageRule | null;
  /** The types the workspace's locations carry, to pick from. */
  storageTypes: readonly string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const { canReadItems } = useWorkspacePermission();
  const categories = useItemCategories(
    workspaceId,
    false,
    open && canReadItems(),
  );
  const { createRule, updateRule } = useInventorySettingsActions(workspaceId);
  const [name, setName] = useState("");
  const [target, setTarget] = useState<"item" | "category">("item");
  const [itemId, setItemId] = useState<string | null>(null);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [types, setTypes] = useState("");
  const [severity, setSeverity] = useState<"warn" | "block">("warn");
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled on opening only
  useEffect(() => {
    if (!open) return;
    setName(rule?.name ?? "");
    setTarget(rule?.category ? "category" : "item");
    setItemId(rule?.item?.id ?? null);
    setCategoryId(rule?.category?.id ?? null);
    setTypes(rule?.storageTypes.join(", ") ?? "");
    setSeverity(rule?.severity ?? "warn");
    setError(null);
  }, [open, rule?.id]);

  const chosen = typesOf(types);
  const ready = Boolean(
    name.trim() &&
      chosen.length > 0 &&
      (target === "item" ? itemId : categoryId),
  );
  const pending = createRule.isPending || updateRule.isPending;
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!ready || pending) return;
    setError(null);
    const input = {
      name: name.trim(),
      itemId: target === "item" ? itemId : null,
      categoryId: target === "category" ? categoryId : null,
      storageTypes: chosen,
      severity,
    };
    try {
      await (rule
        ? updateRule.mutateAsync({ ruleId: rule.id, ...input })
        : createRule.mutateAsync(input));
      onOpenChange(false);
    } catch (caught) {
      setError(
        inventoryErrorText(caught, t("inventory:documents.toast.failed")),
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {rule
                ? t("inventory:settings.rule.editTitle")
                : t("inventory:settings.addRule")}
            </DialogTitle>
            <DialogDescription>
              {t("inventory:settings.rule.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField
              id={`${base}-name`}
              label={t("inventory:settings.rule.name")}
            >
              <Input
                id={`${base}-name`}
                value={name}
                maxLength={100}
                autoComplete="off"
                placeholder={t("inventory:settings.rule.namePlaceholder")}
                onChange={(event) => setName(event.target.value)}
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
              <FormField
                id={`${base}-target`}
                label={t("inventory:settings.rule.target")}
              >
                <OptionSelect
                  id={`${base}-target`}
                  value={target}
                  options={[
                    {
                      value: "item",
                      label: t("inventory:settings.rule.targetItem"),
                    },
                    {
                      value: "category",
                      label: t("inventory:settings.rule.targetCategory"),
                    },
                  ]}
                  onChange={(next) =>
                    setTarget(next === "category" ? "category" : "item")
                  }
                />
              </FormField>
              {target === "item" ? (
                <FormField
                  id={`${base}-item`}
                  label={t("inventory:documents.line.item")}
                >
                  <StockItemPicker
                    id={`${base}-item`}
                    workspaceId={workspaceId}
                    value={itemId}
                    onChange={setItemId}
                  />
                </FormField>
              ) : (
                <FormField
                  id={`${base}-category`}
                  label={t("inventory:settings.rule.category")}
                >
                  <OptionSelect
                    id={`${base}-category`}
                    value={categoryId}
                    noneLabel={t("inventory:settings.rule.chooseCategory")}
                    options={(categories.data?.categories ?? []).map(
                      (category) => ({
                        value: category.id,
                        label: category.name,
                      }),
                    )}
                    onChange={setCategoryId}
                  />
                </FormField>
              )}
            </div>
            <FormField
              id={`${base}-types`}
              label={t("inventory:settings.rule.types")}
              hint={
                storageTypes.length > 0
                  ? t("inventory:settings.rule.typesKnown", {
                      types: storageTypes.join(", "),
                    })
                  : t("inventory:settings.rule.typesNone")
              }
            >
              <Input
                id={`${base}-types`}
                value={types}
                maxLength={500}
                autoComplete="off"
                placeholder={t("inventory:settings.rule.typesPlaceholder")}
                onChange={(event) => setTypes(event.target.value)}
              />
            </FormField>
            <FormField
              id={`${base}-severity`}
              label={t("inventory:settings.rule.severity")}
            >
              <OptionSelect
                id={`${base}-severity`}
                value={severity}
                options={[
                  {
                    value: "warn",
                    label: t("inventory:settings.rule.severityWarn"),
                  },
                  {
                    value: "block",
                    label: t("inventory:settings.rule.severityBlock"),
                  },
                ]}
                onChange={(next) =>
                  setSeverity(next === "block" ? "block" : "warn")
                }
              />
            </FormField>
            {error && (
              <p role="alert" className="text-destructive-foreground text-sm">
                {error}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => onOpenChange(false)}
            >
              {t("inventory:documents.cancel")}
            </Button>
            <Button type="submit" disabled={!ready} loading={pending}>
              {t("inventory:documents.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

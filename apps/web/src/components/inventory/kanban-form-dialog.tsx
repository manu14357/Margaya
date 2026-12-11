import { useId, useState } from "react";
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
import type { KanbanCard } from "@/fetchers/inventory/stock";
import { useSaveKanban } from "@/hooks/mutations/inventory/use-stock-mutations";
import useGetProjects from "@/hooks/queries/project/use-get-projects";
import { toast } from "@/lib/toast";
import { FormField, useChosenItem, useFormSite } from "./document-fields";
import {
  BinPicker,
  QuantityInput,
  SitePicker,
  StockItemPicker,
} from "./pickers";
import { isQuantity } from "./quantity";

type Form = {
  itemId: string | null;
  siteId: string | null;
  binId: string | null;
  fromBinId: string | null;
  quantity: string;
  level: string;
  action: "task" | "transfer";
  projectId: string | null;
};

/** Creates a kanban card, or edits one; a card keeps its item and site. */
export function KanbanFormDialog({
  workspaceId,
  card,
  defaults,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  card?: KanbanCard;
  defaults?: { itemId?: string; siteId?: string };
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const base = useId();
  const id = (name: string) => `${base}-${name}`;
  const save = useSaveKanban(workspaceId);
  const { data: projects } = useGetProjects({ workspaceId });
  const initial = (): Form => ({
    itemId: card?.item.id ?? defaults?.itemId ?? null,
    siteId: card?.site.id ?? defaults?.siteId ?? null,
    binId: card?.bin?.id ?? null,
    fromBinId: card?.fromBin?.id ?? null,
    quantity: card?.quantity ?? "",
    level: card?.levelQuantity ?? "",
    action: card?.action === "transfer" ? "transfer" : "task",
    projectId: card?.project?.id ?? null,
  });
  const [form, setForm] = useState<Form>(initial);
  const [error, setError] = useState<string | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setForm(initial());
      setError(null);
    }
  }
  const set = (patch: Partial<Form>) => {
    setError(null);
    setForm((current) => ({ ...current, ...patch }));
  };
  const { siteId } = useFormSite(workspaceId, form.siteId);
  const item = useChosenItem(workspaceId, form.itemId);
  const transfer = form.action === "transfer";

  const problem = (): string | null => {
    if (!form.itemId) return t("inventory:kanban.form.itemMissing");
    if (!siteId) return t("inventory:locations.form.siteMissing");
    if (!isQuantity(form.quantity))
      return t("inventory:kanban.form.quantityInvalid");
    if (transfer && (!form.binId || !form.fromBinId))
      return t("inventory:kanban.form.binsMissing");
    if (transfer && form.binId === form.fromBinId)
      return t("inventory:kanban.form.sameBin");
    if (!transfer && !form.projectId && !card?.hiddenProject)
      return t("inventory:kanban.form.projectMissing");
    if (form.level !== "" && !isQuantity(form.level))
      return t("inventory:kanban.form.levelInvalid");
    if (form.level !== "" && !form.binId)
      return t("inventory:kanban.form.levelNeedsBin");
    return null;
  };

  const submit = () => {
    const found = problem();
    setError(found);
    if (found || !form.itemId || !siteId) return;
    const values = {
      binId: form.binId,
      fromBinId: transfer ? form.fromBinId : null,
      quantity: form.quantity,
      levelQuantity: form.level || null,
      action: form.action,
      // A project this person can't see stays unless they choose another.
      ...(card?.hiddenProject && !form.projectId && !transfer
        ? {}
        : { projectId: transfer ? null : form.projectId }),
    };
    save.mutate(
      card
        ? { id: card.id, patch: values }
        : { id: null, card: { ...values, itemId: form.itemId, siteId } },
      {
        onSuccess: (saved) => {
          toast.success(
            card
              ? t("inventory:kanban.form.saved")
              : t("inventory:kanban.form.created", { number: saved.number }),
          );
          onOpenChange(false);
        },
        onError: (caught) =>
          setError(errorText(caught, t("inventory:kanban.saveFailed"))),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {card
                ? t("inventory:kanban.form.editTitle", { number: card.number })
                : t("inventory:kanban.form.title")}
            </DialogTitle>
            <DialogDescription>
              {t("inventory:kanban.form.description")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="space-y-4">
            <FormField
              id={id("item")}
              label={t("inventory:kanban.form.item")}
              hint={card ? t("inventory:kanban.form.itemFixed") : undefined}
            >
              <StockItemPicker
                id={id("item")}
                workspaceId={workspaceId}
                siteId={siteId ?? undefined}
                disabled={Boolean(card)}
                value={form.itemId}
                onChange={(itemId) => set({ itemId })}
              />
            </FormField>
            <div className="grid gap-4 sm:grid-cols-2">
              <FormField
                id={id("site")}
                label={t("inventory:locations.form.site")}
              >
                <SitePicker
                  id={id("site")}
                  workspaceId={workspaceId}
                  disabled={Boolean(card)}
                  value={siteId}
                  onChange={(next) =>
                    set({ siteId: next, binId: null, fromBinId: null })
                  }
                />
              </FormField>
              <FormField
                id={id("quantity")}
                label={t("inventory:kanban.form.quantity")}
              >
                <QuantityInput
                  id={id("quantity")}
                  value={form.quantity}
                  onChange={(quantity) => set({ quantity })}
                  unitCode={item?.unit.code}
                  decimals={item?.unit.decimals}
                />
              </FormField>
            </div>
            <FormField
              id={id("bin")}
              label={t("inventory:kanban.form.bin")}
              hint={t("inventory:kanban.form.binHint")}
            >
              <BinPicker
                id={id("bin")}
                workspaceId={workspaceId}
                siteId={siteId}
                noneLabel={t("inventory:kanban.form.binNone")}
                value={form.binId}
                onChange={(binId) => set({ binId })}
              />
            </FormField>
            <FormField
              id={id("action")}
              label={t("inventory:kanban.form.action")}
            >
              <OptionSelect
                id={id("action")}
                value={form.action}
                options={[
                  {
                    value: "task",
                    label: t("inventory:kanban.form.actionTask"),
                  },
                  {
                    value: "transfer",
                    label: t("inventory:kanban.form.actionTransfer"),
                  },
                ]}
                onChange={(next) =>
                  set({ action: next === "transfer" ? "transfer" : "task" })
                }
              />
            </FormField>
            {transfer ? (
              <FormField
                id={id("from")}
                label={t("inventory:kanban.form.fromBin")}
              >
                <BinPicker
                  id={id("from")}
                  workspaceId={workspaceId}
                  siteId={siteId}
                  itemId={form.itemId}
                  unitCode={item?.unit.code}
                  value={form.fromBinId}
                  onChange={(fromBinId) => set({ fromBinId })}
                />
              </FormField>
            ) : (
              <FormField
                id={id("project")}
                label={t("inventory:kanban.form.project")}
                hint={
                  card?.hiddenProject
                    ? t("inventory:stock.planning.projectHidden")
                    : undefined
                }
              >
                <OptionSelect
                  id={id("project")}
                  value={form.projectId}
                  noneLabel={t("inventory:kanban.form.projectNone")}
                  options={(projects ?? []).map((project) => ({
                    value: project.id,
                    label: project.name,
                  }))}
                  onChange={(projectId) => set({ projectId })}
                />
              </FormField>
            )}
            <FormField
              id={id("level")}
              label={t("inventory:kanban.form.level")}
              hint={t("inventory:kanban.form.levelHint")}
            >
              <QuantityInput
                id={id("level")}
                value={form.level}
                onChange={(level) => set({ level })}
                unitCode={item?.unit.code}
                decimals={item?.unit.decimals}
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
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              {t("common:actions.cancel")}
            </Button>
            <Button type="submit" loading={save.isPending}>
              {card
                ? t("inventory:kanban.form.save")
                : t("inventory:kanban.form.create")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

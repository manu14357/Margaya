import { Plus, Trash2 } from "lucide-react";
import { useDeferredValue, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ItemPicker } from "@/components/item-method/item-picker";
import {
  ConfirmDelete,
  errorText,
  LoadError,
  OptionSelect,
  RecordSection,
  RowsSkeleton,
  SectionEmpty,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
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
import {
  clearFormula,
  deleteFormulaOutput,
  type ItemFormula,
  saveFormulaOutput,
  setFormula,
} from "@/fetchers/configurator/configurator";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import { useEngineeringWrite } from "@/hooks/mutations/configurator/use-configurator-mutations";
import { useItemFormula } from "@/hooks/queries/configurator/use-configurator";
import { toast } from "@/lib/toast";
import { typedDecimal } from "@/lib/typed-decimal";

type Output = NonNullable<ItemFormula["formula"]>["outputs"][number];
type OutputKind = Output["kind"];
const OUTPUT_KINDS: readonly OutputKind[] = ["co_product", "by_product"];

export function useOutputKindLabel() {
  const { t } = useTranslation();
  return (kind: OutputKind) =>
    kind === "co_product"
      ? t("configurator:formula.kinds.co_product")
      : t("configurator:formula.kinds.by_product");
}

/** A positive decimal as the API takes it ("2,5" too), or null. */
export function positiveDecimal(value: string) {
  const text = typedDecimal(value);
  return /^\d+(\.\d+)?$/.test(text) && Number(text) > 0 ? text : null;
}

/**
 * Process manufacturing: a made item whose method is a formula for one batch.
 * Scaling shows the ingredients for any quantity; co-products and
 * by-products come out of every batch and are received on the work order.
 */
export function ItemFormulaSection({
  workspaceId,
  itemId,
  canEdit,
}: {
  workspaceId: string;
  itemId: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kindLabel = useOutputKindLabel();
  const [scale, setScale] = useState("");
  const scaled = positiveDecimal(useDeferredValue(scale)) ?? undefined;
  const formula = useItemFormula(workspaceId, itemId, scaled);
  const write = useEngineeringWrite(workspaceId);
  const [batch, setBatch] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [removing, setRemoving] = useState<Output | null>(null);
  const title = t("configurator:formula.title");
  const fail = (caught: unknown) =>
    toast.error(errorText(caught, t("configurator:errors.generic")));

  if (formula.isPending) {
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <RowsSkeleton rows={2} />
      </RecordSection>
    );
  }
  if (formula.isError) {
    return (
      <RecordSection id={`${id}-title`} title={title}>
        <LoadError onRetry={() => void formula.refetch()} />
      </RecordSection>
    );
  }
  const data = formula.data.formula;
  const saveBatch = () => {
    const size = positiveDecimal(batch ?? "");
    if (!size) {
      toast.error(t("configurator:formula.batchInvalid"));
      return;
    }
    write.mutate(() => setFormula(itemId, size), {
      onSuccess: () => setBatch(null),
      onError: fail,
    });
  };

  if (!data) {
    return (
      <RecordSection id={`${id}-title`} title={title}>
        {canEdit ? (
          <div className="flex flex-wrap items-end gap-2 rounded-md border border-border border-dashed px-3 py-2.5">
            <p className="w-full text-muted-foreground text-sm">
              {t("configurator:formula.empty")}
            </p>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-batch`}>
                {t("configurator:formula.batchSize")}
              </Label>
              <Input
                id={`${id}-batch`}
                size="sm"
                inputMode="decimal"
                className="w-32"
                value={batch ?? ""}
                onChange={(event) => setBatch(event.target.value)}
              />
            </div>
            <Button size="sm" loading={write.isPending} onClick={saveBatch}>
              {t("configurator:formula.make")}
            </Button>
          </div>
        ) : (
          <SectionEmpty>{t("configurator:formula.emptyReadOnly")}</SectionEmpty>
        )}
      </RecordSection>
    );
  }

  return (
    <RecordSection
      id={`${id}-title`}
      title={title}
      actions={
        canEdit && (
          <>
            <Button size="xs" variant="ghost" onClick={() => setStopping(true)}>
              {t("configurator:formula.stop")}
            </Button>
            <Button size="xs" onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              {t("configurator:formula.addOutput")}
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-card p-3">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-batch`}>
            {t("configurator:formula.batchSize")}
          </Label>
          <div className="flex items-center gap-1.5">
            <Input
              id={`${id}-batch`}
              size="sm"
              inputMode="decimal"
              className="w-28"
              disabled={!canEdit}
              value={batch ?? data.batchSize}
              onChange={(event) => setBatch(event.target.value)}
            />
            {canEdit && batch !== null && batch !== data.batchSize && (
              <Button size="xs" loading={write.isPending} onClick={saveBatch}>
                {t("configurator:actions.save")}
              </Button>
            )}
          </div>
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${id}-scale`}>
            {t("configurator:formula.scaleTo")}
          </Label>
          <Input
            id={`${id}-scale`}
            size="sm"
            inputMode="decimal"
            className="w-28"
            placeholder={data.batchSize}
            value={scale}
            onChange={(event) => setScale(event.target.value)}
          />
        </div>
        <p className="text-muted-foreground text-xs">
          {t("configurator:formula.batches", { count: Number(data.batches) })}
          {data.methodVersion !== null &&
            ` · ${t("configurator:formula.methodVersion", { version: data.methodVersion })}`}
        </p>
      </div>
      <h3 className="font-medium text-muted-foreground text-xs">
        {t("configurator:formula.ingredients")}
      </h3>
      {data.ingredients.length === 0 ? (
        <SectionEmpty>{t("configurator:formula.noIngredients")}</SectionEmpty>
      ) : (
        <SectionList>
          {data.ingredients.map((line) => (
            <li
              key={line.itemId}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium tabular-nums">{line.number}</span>{" "}
                <span className="text-muted-foreground">{line.name}</span>
              </span>
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("configurator:formula.perBatch", {
                  quantity: line.perBatch,
                })}
              </span>
              <span className="tabular-nums">
                {line.quantity} {line.unitCode}
              </span>
            </li>
          ))}
        </SectionList>
      )}
      <h3 className="font-medium text-muted-foreground text-xs">
        {t("configurator:formula.outputs")}
      </h3>
      {data.outputs.length === 0 ? (
        <SectionEmpty>{t("configurator:formula.noOutputs")}</SectionEmpty>
      ) : (
        <SectionList>
          {data.outputs.map((output) => (
            <li
              key={output.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 truncate">
                <span className="font-medium tabular-nums">
                  {output.number}
                </span>{" "}
                <span className="text-muted-foreground">{output.name}</span>
              </span>
              <Badge
                variant={output.kind === "co_product" ? "info" : "secondary"}
              >
                {kindLabel(output.kind)}
              </Badge>
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("configurator:formula.perBatch", {
                  quantity: output.perBatch,
                })}
              </span>
              <span className="tabular-nums">
                {output.quantity} {output.unitCode}
              </span>
              {canEdit && (
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("configurator:actions.deleteNamed", {
                    name: output.number,
                  })}
                  onClick={() => setRemoving(output)}
                >
                  <Trash2 aria-hidden />
                </Button>
              )}
            </li>
          ))}
        </SectionList>
      )}
      {adding && (
        <OutputDialog
          workspaceId={workspaceId}
          itemId={itemId}
          excludeIds={[itemId, ...data.outputs.map((output) => output.itemId)]}
          onOpenChange={setAdding}
        />
      )}
      <ConfirmDelete
        name={removing?.number ?? ""}
        description={t("configurator:formula.deleteOutputDescription")}
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        pending={write.isPending}
        onConfirm={() =>
          removing &&
          write.mutate(() => deleteFormulaOutput(itemId, removing.id), {
            onSuccess: () => setRemoving(null),
            onError: fail,
          })
        }
      />
      <ConfirmDelete
        name={title}
        title={t("configurator:formula.stopTitle")}
        action={t("configurator:formula.stop")}
        description={t("configurator:formula.stopDescription")}
        open={stopping}
        onOpenChange={setStopping}
        pending={write.isPending}
        onConfirm={() =>
          write.mutate(() => clearFormula(itemId), {
            onSuccess: () => setStopping(false),
            onError: fail,
          })
        }
      />
    </RecordSection>
  );
}

function OutputDialog({
  workspaceId,
  itemId,
  excludeIds,
  onOpenChange,
}: {
  workspaceId: string;
  itemId: string;
  excludeIds: string[];
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const kindLabel = useOutputKindLabel();
  const write = useEngineeringWrite(workspaceId);
  const [output, setOutput] = useState<ItemPickerItem | null>(null);
  const [kind, setKind] = useState<OutputKind>("by_product");
  const [quantity, setQuantity] = useState("1");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!output) return;
    setError(null);
    write.mutate(
      () =>
        saveFormulaOutput(itemId, {
          outputItemId: output.id,
          kind,
          quantity: typedDecimal(quantity),
        }),
      {
        onSuccess: () => onOpenChange(false),
        onError: (caught) =>
          setError(errorText(caught, t("configurator:errors.generic"))),
      },
    );
  };

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent>
        <form onSubmit={submit} className="contents">
          <DialogHeader>
            <DialogTitle>
              {t("configurator:formula.addOutputTitle")}
            </DialogTitle>
            <DialogDescription>
              {t("configurator:formula.addOutputDescription")}
            </DialogDescription>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-3">
            <ItemPicker
              workspaceId={workspaceId}
              kinds={["part", "material", "consumable"]}
              excludeIds={excludeIds}
              value={output}
              onChange={setOutput}
              label={t("configurator:formula.outputItem")}
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-kind`}>
                  {t("configurator:formula.kind")}
                </Label>
                <OptionSelect
                  id={`${id}-kind`}
                  value={kind}
                  onChange={(value) =>
                    setKind((value as OutputKind) ?? "by_product")
                  }
                  options={OUTPUT_KINDS.map((value) => ({
                    value,
                    label: kindLabel(value),
                  }))}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-quantity`}>
                  {t("configurator:formula.quantityPerBatch")}
                </Label>
                <Input
                  id={`${id}-quantity`}
                  inputMode="decimal"
                  required
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              </div>
            </div>
            {error && (
              <p role="alert" className="text-destructive text-sm">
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
              {t("configurator:actions.cancel")}
            </Button>
            <Button type="submit" loading={write.isPending} disabled={!output}>
              {t("configurator:actions.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

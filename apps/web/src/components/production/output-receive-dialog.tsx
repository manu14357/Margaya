import { compareDecimal } from "@margaya/apps";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { BinPicker, QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type {
  OrderOutput,
  OrderUnit,
  ReceiveOutputInput,
} from "@/fetchers/production/materials";
import { useMaterialMutations } from "@/hooks/mutations/production/use-material-mutations";
import { toast } from "@/lib/toast";
import { byLot, type MaterialOrder, useMaterialPosting } from "./material-ui";

/** Units that can still come in, the finished ones first. */
export const openUnits = (units: readonly OrderUnit[]) => {
  const open = units.filter(
    (unit) =>
      unit.status !== "scrapped" && compareDecimal(unit.received, "0") === 0,
  );
  const finished = (unit: OrderUnit) => unit.status === "completed";
  return [...open.filter(finished), ...open.filter((unit) => !finished(unit))];
};

/**
 * Takes finished pieces into stock: all that wait at first, fewer when only
 * a part is ready. The batch or serial numbers made at release are used
 * unless someone names others.
 */
export function OutputReceiveDialog({
  workspaceId,
  order,
  output,
  open,
  onOpenChange,
  onPrintLabels,
}: {
  workspaceId: string;
  order: MaterialOrder;
  output: OrderOutput;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Offered after receiving: the batches or serial numbers that came in. */
  onPrintLabels?: (received: { lotIds: string[]; quantity: string }) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const { receive } = useMaterialMutations(workspaceId, order.id);
  const posting = useMaterialPosting();
  const [quantity, setQuantity] = useState("");
  const [binId, setBinId] = useState<string | null>(null);
  const [units, setUnits] = useState<ReadonlySet<string>>(new Set());
  const [lots, setLots] = useState<LotLine[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const serial = byLot(output, output.tracking) && output.tracking === "serial";
  const batch = byLot(output, output.tracking) && output.tracking === "batch";
  const waitingUnits = serial ? openUnits(output.units) : [];
  const planned = output.units.find((unit) => unit.status !== "scrapped");

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens only
  useEffect(() => {
    if (!open) return;
    setQuantity(output.waiting);
    setUnits(
      new Set(
        waitingUnits
          .slice(0, Math.ceil(Number(output.waiting)))
          .map((unit) => unit.lotId),
      ),
    );
    setBinId(null);
    setLots(null);
    setError(null);
  }, [open]);

  const taking = serial ? String(units.size) : quantity;
  const tooMany =
    isQuantity(taking) && compareDecimal(taking, output.waiting) > 0;
  const ready =
    isQuantity(taking) &&
    !tooMany &&
    (!lots || lotsComplete(taking, lots, "in"));

  const submit = () => {
    if (!ready || posting.pending) return;
    setError(null);
    const what: ReceiveOutputInput = {
      quantity: taking,
      binId,
      ...(serial
        ? { lots: [...units].map((lotId) => ({ lotId, quantity: "1" })) }
        : lots
          ? { lots: lotInputs(lots) }
          : {}),
    };
    void posting.run(
      what,
      async (extra) => {
        const { quantity: received } = await receive.mutateAsync({
          ...what,
          ...extra,
        });
        // The lots known before posting; a batch numbered here by hand is
        // printed from its own page or with all unit labels.
        const lotIds = serial
          ? [...units]
          : batch
            ? lots
              ? lots.flatMap((line) => line.lotId ?? [])
              : planned
                ? [planned.lotId]
                : []
            : [];
        toast.success(
          t("production:output.receivedToast", {
            quantity: format(received, output.unit),
          }),
          onPrintLabels &&
            (lotIds.length > 0 || !byLot(output, output.tracking))
            ? {
                action: {
                  label: t("printing:print.labelsAction"),
                  onClick: () => onPrintLabels({ lotIds, quantity: received }),
                },
              }
            : undefined,
        );
        onOpenChange(false);
      },
      setError,
    );
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-lg"
        open={open}
        onOpenChange={onOpenChange}
        title={t("production:output.receiveTitle", { number: order.number })}
        description={
          output.inventory
            ? t("production:output.receiveDescription")
            : t("production:output.receiveCountOnly")
        }
        submitLabel={t("production:output.receive")}
        submitDisabled={!ready}
        pending={posting.pending}
        error={error}
        onSubmit={submit}
      >
        {serial ? (
          <fieldset className="min-w-0 space-y-2">
            <legend className="font-medium text-sm">
              {t("production:output.whichUnits")}
            </legend>
            <p className="text-muted-foreground text-xs">
              {t("production:output.waiting", {
                quantity: format(output.waiting, output.unit),
              })}
            </p>
            <ul className="max-h-64 divide-y divide-border/60 overflow-y-auto rounded-md border border-border">
              {waitingUnits.map((unit) => (
                <li key={unit.lotId}>
                  {/* biome-ignore lint/a11y/noLabelWithoutControl: the checkbox is inside */}
                  <label className="flex min-h-10 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-sm pointer-coarse:min-h-11">
                    <Checkbox
                      checked={units.has(unit.lotId)}
                      onCheckedChange={(checked) =>
                        setUnits((current) => {
                          const next = new Set(current);
                          if (checked) next.add(unit.lotId);
                          else next.delete(unit.lotId);
                          return next;
                        })
                      }
                    />
                    <span className="min-w-0 break-all font-mono">
                      {unit.number}
                    </span>
                    {unit.status === "completed" && (
                      <span className="ms-auto text-muted-foreground text-xs">
                        {t("production:output.unit.finished")}
                      </span>
                    )}
                  </label>
                </li>
              ))}
            </ul>
            <p
              className={
                tooMany
                  ? "text-destructive-foreground text-xs"
                  : "text-muted-foreground text-xs"
              }
            >
              {t("production:output.chosen", { count: units.size })}
            </p>
          </fieldset>
        ) : (
          <FormField
            id={`${id}-quantity`}
            label={t("production:output.quantity")}
            hint={t("production:output.waiting", {
              quantity: format(output.waiting, output.unit),
            })}
          >
            <QuantityInput
              id={`${id}-quantity`}
              value={quantity}
              unitCode={output.unit}
              decimals={output.decimals}
              invalid={tooMany}
              onChange={setQuantity}
            />
          </FormField>
        )}
        {output.inventory && (
          <FormField
            id={`${id}-bin`}
            label={t("production:output.putIn")}
            hint={
              order.site
                ? t("production:output.atSite", { site: order.site.name })
                : undefined
            }
          >
            <BinPicker
              id={`${id}-bin`}
              workspaceId={workspaceId}
              siteId={order.site?.id ?? null}
              itemId={order.item.id}
              unitCode={output.unit}
              noneLabel={output.bin?.code ?? t("production:output.usualPlace")}
              value={binId}
              onChange={setBinId}
            />
          </FormField>
        )}
        {batch &&
          (lots ? (
            <div className="space-y-2">
              <LotLinesField
                workspaceId={workspaceId}
                itemId={order.item.id}
                siteId={order.site?.id ?? null}
                binId={binId}
                direction="in"
                quantity={taking}
                value={lots}
                onChange={setLots}
              />
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setLots(null)}
              >
                {t("production:output.ownBatch")}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border px-3 py-2 text-sm">
              <span className="min-w-0 break-words">
                {planned
                  ? t("production:output.intoBatch", {
                      number: planned.number,
                    })
                  : t("production:output.intoNewBatch")}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() =>
                  setLots([
                    {
                      ...(planned
                        ? { lotId: planned.lotId, number: planned.number }
                        : {}),
                      quantity: isQuantity(taking) ? taking : "",
                    },
                  ])
                }
              >
                {t("production:output.changeBatch")}
              </Button>
            </div>
          ))}
      </FormDialog>
      {posting.dialog}
    </>
  );
}

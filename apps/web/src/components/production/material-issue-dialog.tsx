import { compareDecimal } from "@margaya/apps";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BinPicker,
  QuantityInput,
  stockItemCode,
} from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  KnownLotsField,
  knownLotInputs,
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { Button } from "@/components/ui/button";
import type {
  OrderMaterial,
  OrderMaterials,
} from "@/fetchers/production/materials";
import { useMaterialMutations } from "@/hooks/mutations/production/use-material-mutations";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { byLot, type MaterialOrder, useMaterialPosting } from "./material-ui";

/** The lots on the order, as the field that asks how much of each wants them. */
const onOrder = (line: OrderMaterial) =>
  line.lots.map(({ lotId, number, quantity }) => ({
    lotId,
    number,
    left: quantity,
  }));

/**
 * The lots of one line as the API takes them, or null while they don't add
 * up. Coming back, one lot or everything needs no answer from anybody.
 */
function lotsOf(
  line: OrderMaterial,
  { quantity, lots }: Entry,
  mode: MoveMode,
) {
  if (mode === "issue") {
    return lotsComplete(quantity, lots, "out")
      ? lotInputs(lots).flatMap((lot) =>
          "lotId" in lot
            ? [
                {
                  lotId: lot.lotId,
                  quantity: lot.quantity,
                  ...(lot.overrideReason
                    ? { overrideReason: lot.overrideReason }
                    : {}),
                },
              ]
            : [],
        )
      : null;
  }
  const known = knownLotInputs(onOrder(line), quantity, lots);
  if (!known.ready) return null;
  const [only, ...others] = line.lots;
  return (
    known.lots ??
    (only && others.length === 0
      ? [{ lotId: only.lotId, quantity }]
      : line.lots.map((lot) => ({ lotId: lot.lotId, quantity: lot.quantity })))
  );
}

type Entry = {
  quantity: string;
  binId: string | null;
  lots: LotLine[];
};
export type MoveMode = "issue" | "return";

const isZero = (value: string) => compareDecimal(value || "0", "0") === 0;

/** What one line can still move: what is needed, or what is on the order. */
const movable = (material: OrderMaterial, mode: MoveMode) =>
  mode === "issue" ? material.remaining : material.issued;

/**
 * Takes material out of stock for the order, or brings it back: one line or
 * all of them. Batches and serial numbers are named, the rest only counted.
 */
export function MaterialIssueDialog({
  workspaceId,
  order,
  data,
  mode,
  materialId,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: MaterialOrder;
  data: OrderMaterials;
  mode: MoveMode;
  /** One line only; left out: every line something can be moved of. */
  materialId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const { issue, giveBack } = useMaterialMutations(workspaceId, order.id);
  const posting = useMaterialPosting();
  // The lines as they were when the dialog opened: typing is never lost.
  const [lines, setLines] = useState<OrderMaterial[]>([]);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [error, setError] = useState<string | null>(null);

  const tracked = (line: OrderMaterial) => byLot(data, line.item.tracking);
  const everything = (from: readonly OrderMaterial[], fill: boolean) =>
    Object.fromEntries(
      from.map((line): [string, Entry] => [
        line.id,
        {
          quantity:
            fill && !isZero(movable(line, mode)) ? movable(line, mode) : "",
          // Left alone, the API takes it from the line's own place first.
          binId: null,
          lots: [],
        },
      ]),
    );

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    const shown = data.materials.filter((line) =>
      materialId
        ? line.id === materialId
        : !isZero(movable(line, mode)) &&
          // Its label is scanned instead.
          !(mode === "issue" && data.requireTrackedScan && tracked(line)),
    );
    setLines(shown);
    // An issue proposes what is needed; what comes back only someone knows.
    setEntries(everything(shown, mode === "issue"));
    setError(null);
  }, [open]);

  const change = (id: string, patch: Partial<Entry>) =>
    setEntries((current) => ({
      ...current,
      [id]: { ...(current[id] as Entry), ...patch },
    }));
  const entryOf = (line: OrderMaterial): Entry =>
    entries[line.id] ?? { quantity: "", binId: null, lots: [] };
  const moving = lines.filter((line) => isQuantity(entryOf(line).quantity));
  const incomplete = moving.some(
    (line) => tracked(line) && !lotsOf(line, entryOf(line), mode),
  );

  const submit = () => {
    if (moving.length === 0 || incomplete || posting.pending) return;
    setError(null);
    const what = moving.map((line) => ({
      materialId: line.id,
      quantity: entryOf(line).quantity,
      binId: entryOf(line).binId,
      ...(tracked(line)
        ? { lots: lotsOf(line, entryOf(line), mode) ?? [] }
        : {}),
    }));
    void posting.run(
      what,
      async (extra) => {
        const call = mode === "issue" ? issue : giveBack;
        const sent = await call.mutateAsync({
          lines: what,
          ...extra,
          summary:
            mode === "issue"
              ? t("production:materials.move.issueTitle", {
                  number: order.number,
                })
              : t("production:materials.move.returnTitle", {
                  number: order.number,
                }),
        });
        if (sent.queued) toast.success(t("inventory:savedOnDevice"));
        else {
          const { number } = sent.data;
          toast.success(
            mode === "issue"
              ? t("production:materials.move.issued", { number })
              : t("production:materials.move.returned", { number }),
          );
        }
        onOpenChange(false);
      },
      setError,
    );
  };

  const single = materialId ? lines[0] : undefined;
  return (
    <>
      <FormDialog
        className="sm:max-w-2xl"
        open={open}
        onOpenChange={onOpenChange}
        title={
          mode === "issue"
            ? t("production:materials.move.issueTitle", {
                number: order.number,
              })
            : t("production:materials.move.returnTitle", {
                number: order.number,
              })
        }
        description={
          !data.inventory
            ? t("production:materials.move.countOnly")
            : mode === "issue"
              ? t("production:materials.move.issueDescription")
              : t("production:materials.move.returnDescription")
        }
        submitLabel={
          mode === "issue"
            ? t("production:materials.issue")
            : t("production:materials.return")
        }
        submitDisabled={moving.length === 0 || incomplete}
        pending={posting.pending}
        error={error}
        onSubmit={submit}
      >
        {lines.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            {mode === "issue"
              ? t("production:materials.move.nothingToIssue")
              : t("production:materials.move.nothingToReturn")}
          </p>
        ) : (
          <div className="min-w-0 space-y-2">
            {!single && (
              <div className="flex justify-end gap-1 pointer-coarse:gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setEntries(everything(lines, true))}
                >
                  {t("production:materials.move.all")}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  onClick={() => setEntries(everything(lines, false))}
                >
                  {t("production:materials.move.none")}
                </Button>
              </div>
            )}
            <ul className="divide-y divide-border/60 rounded-md border border-border">
              {lines.map((line) => {
                const entry = entryOf(line);
                const { item } = line;
                return (
                  <li key={line.id} className="space-y-2 px-3 py-2.5">
                    <div
                      className={cn(
                        "grid gap-2 sm:items-center sm:gap-3",
                        data.inventory
                          ? "sm:grid-cols-[minmax(0,1fr)_9rem_11rem]"
                          : "sm:grid-cols-[minmax(0,1fr)_9rem]",
                      )}
                    >
                      <div className="min-w-0">
                        <p className="break-words font-medium text-sm">
                          {item.name}
                        </p>
                        <p className="text-muted-foreground text-xs">
                          <span className="font-mono">
                            {stockItemCode(item)}
                          </span>
                          {" · "}
                          {mode === "issue"
                            ? t("production:materials.move.needed", {
                                quantity: format(line.remaining, item.unit),
                                required: format(line.required, item.unit),
                              })
                            : t("production:materials.move.onOrder", {
                                quantity: format(line.issued, item.unit),
                              })}
                        </p>
                      </div>
                      <QuantityInput
                        label={t("production:materials.move.quantityOf", {
                          name: item.name,
                        })}
                        value={entry.quantity}
                        unitCode={item.unit}
                        decimals={item.decimals}
                        placeholder="0"
                        onChange={(quantity) => change(line.id, { quantity })}
                      />
                      {data.inventory && (
                        <BinPicker
                          workspaceId={workspaceId}
                          siteId={order.site?.id ?? null}
                          itemId={item.id}
                          unitCode={item.unit}
                          label={
                            mode === "issue"
                              ? t("production:materials.move.fromOf", {
                                  name: item.name,
                                })
                              : t("production:materials.move.toOf", {
                                  name: item.name,
                                })
                          }
                          noneLabel={
                            mode === "return"
                              ? t("production:materials.move.whereItWas")
                              : line.bin
                                ? t("production:materials.move.firstBin", {
                                    bin: line.bin.code,
                                  })
                                : t("production:materials.move.anyBin")
                          }
                          value={entry.binId}
                          onChange={(binId) => change(line.id, { binId })}
                        />
                      )}
                    </div>
                    {tracked(line) &&
                      (mode === "return" ? (
                        <KnownLotsField
                          lots={onOrder(line)}
                          unit={{ code: item.unit, decimals: item.decimals }}
                          serial={item.tracking === "serial"}
                          quantity={entry.quantity}
                          value={entry.lots}
                          onChange={(lots) => change(line.id, { lots })}
                        />
                      ) : (
                        isQuantity(entry.quantity) && (
                          <LotLinesField
                            workspaceId={workspaceId}
                            itemId={item.id}
                            siteId={order.site?.id ?? null}
                            binId={entry.binId}
                            direction="out"
                            quantity={entry.quantity}
                            value={entry.lots}
                            onChange={(lots) => change(line.id, { lots })}
                          />
                        )
                      ))}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </FormDialog>
      {posting.dialog}
    </>
  );
}

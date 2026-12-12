import { multiplyDecimal, roundDecimal } from "@margaya/apps";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import {
  BinPicker,
  QuantityInput,
  SitePicker,
} from "@/components/inventory/pickers";
import { isQuantity } from "@/components/inventory/quantity";
import {
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { Order, OrderLine, Receipt } from "@/fetchers/purchasing/orders";
import type { OrderMutations } from "@/hooks/mutations/purchasing/use-order-mutations";
import { useSites } from "@/hooks/queries/site/use-sites";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import {
  lineTitle,
  useLineQuantity,
  useOrderError,
  useOrderProblem,
} from "./order-ui";
import { FormDialog } from "./quote-forms";
import { trimZeros } from "./quote-ui";
import { FormField, orNull, useGuardedSave } from "./supplier-ui";

type Entry = {
  quantity: string;
  binId: string | null;
  /** Batches or serial numbers; empty for an item without them. */
  lots: LotLine[];
};

/** Lots are counted in the item's own unit, not by the box it is bought in. */
const inItemUnit = (line: OrderLine, quantity: string) =>
  roundDecimal(multiplyDecimal(quantity, line.conversionFactor));

/** What is still to come, as the first suggestion. */
const everything = (lines: readonly OrderLine[]) =>
  Object.fromEntries(
    lines.map((line) => [
      line.id,
      {
        quantity: trimZeros(line.outstandingQuantity),
        binId: null,
        lots: [],
      } as Entry,
    ]),
  );

/**
 * Books what arrived: all of it at first, changed line by line when only a
 * part came. The API decides how much may come over the ordered quantity.
 */
export function OrderReceiveDialog({
  workspaceId,
  order,
  receive,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: Order;
  receive: OrderMutations["receive"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const quantity = useLineQuantity();
  const describe = useOrderProblem();
  const explain = useOrderError();
  const sites = useSites(workspaceId);
  // The lines as they were when the dialog opened: typing is never lost.
  const [lines, setLines] = useState<OrderLine[]>([]);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [siteId, setSiteId] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  // Off by default: a receipt changes no price list unless asked.
  const [savePrices, setSavePrices] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const permissions = useWorkspacePermission();
  const guarded = useGuardedSave<Receipt>((caught) =>
    setError(explain(caught)),
  );
  // Sent again it books nothing more; a changed quantity is another receipt.
  const submission = useSubmissionKey();
  const saving = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    const waiting = order.lines.filter((line) => !line.complete);
    submission.settle();
    setLines(waiting);
    setEntries(everything(waiting));
    setSiteId(order.shipToSite?.id ?? null);
    setDate("");
    setReference("");
    setNotes("");
    setSavePrices(false);
    setError(null);
  }, [open]);

  const live = (sites.data ?? []).filter((site) => !site.archivedAt);
  const site = siteId ?? (live.length === 1 ? (live[0]?.id ?? null) : null);
  const change = (lineId: string, patch: Partial<Entry>) =>
    setEntries((current) => ({
      ...current,
      [lineId]: { ...(current[lineId] as Entry), ...patch },
    }));
  // Only items are put away somewhere; text lines need no second column.
  const placed = order.inventoryOn && lines.some((line) => line.item);
  const typed = (line: OrderLine) => entries[line.id]?.quantity ?? "";
  const arriving = lines.filter((line) => isQuantity(typed(line)));
  const wrong = lines.some(
    (line) => typed(line) !== "" && !isQuantity(typed(line), true),
  );

  const lotsOf = (line: OrderLine) => entries[line.id]?.lots ?? [];
  const unnamed = arriving.some(
    (line) =>
      lotsOf(line).length > 0 &&
      !lotsComplete(inItemUnit(line, typed(line)), lotsOf(line), "in"),
  );
  const ready = Boolean(site) && arriving.length > 0 && !wrong && !unnamed;
  // Offered to who may change the order and the supplier's price list, when
  // a line arriving has an item and a price.
  const maySavePrices =
    permissions.canUpdatePurchaseOrders() &&
    permissions.canUpdateSuppliers() &&
    arriving.some(
      (line) => line.item && line.unitPrice && Number(line.unitPrice) > 0,
    );

  const submit = () => {
    if (!site || !ready) return;
    setError(null);
    // A second press while the first is running, or asks its question.
    if (saving.current) return;
    saving.current = true;
    const what = {
      siteId: site,
      ...(date ? { postingDate: date } : {}),
      reference: orNull(reference),
      notes: orNull(notes),
      lines: arriving.map((line) => ({
        lineId: line.id,
        quantity: typed(line),
        binId: entries[line.id]?.binId ?? null,
        ...(lotsOf(line).length > 0 ? { lots: lotInputs(lotsOf(line)) } : {}),
      })),
      ...(maySavePrices && savePrices ? { savePrices: true } : {}),
    };
    const run = guarded.save(async (acknowledgedWarnings) => {
      const receipt = await receive.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      toast.success(
        t("purchasing:orders.toast.received", { number: receipt.number }),
      );
      onOpenChange(false);
      return receipt;
    });
    void run.finally(() => {
      saving.current = false;
    });
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-2xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("purchasing:orders.receive.title", { number: order.number })}
        description={
          order.inventoryOn
            ? t("purchasing:orders.receive.description")
            : t("purchasing:orders.receive.descriptionCount")
        }
        submitLabel={t("purchasing:orders.receive.submit")}
        submitDisabled={!ready}
        pending={receive.isPending}
        error={error}
        onSubmit={submit}
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <FormField
            id={id("site")}
            label={t("purchasing:orders.receive.site")}
            hint={
              sites.data && live.length === 0
                ? t("purchasing:orders.receive.noSites")
                : undefined
            }
          >
            <SitePicker
              id={id("site")}
              workspaceId={workspaceId}
              value={site}
              onChange={(next) => {
                setSiteId(next);
                // A location belongs to one site.
                setEntries((current) =>
                  Object.fromEntries(
                    Object.entries(current).map(([lineId, entry]) => [
                      lineId,
                      { ...entry, binId: null },
                    ]),
                  ),
                );
              }}
            />
          </FormField>
          <FormField
            id={id("date")}
            label={t("purchasing:orders.receive.date")}
            hint={t("purchasing:orders.receive.dateHint")}
          >
            <Input
              id={id("date")}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </FormField>
          <FormField
            id={id("reference")}
            label={t("purchasing:orders.receive.reference")}
          >
            <Input
              id={id("reference")}
              value={reference}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => setReference(event.target.value)}
            />
          </FormField>
        </div>
        <fieldset className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend className="float-left font-medium text-sm">
              {t("purchasing:orders.receive.lines")}
            </legend>
            <div className="flex gap-1 pointer-coarse:gap-2">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setEntries(everything(lines))}
              >
                {t("purchasing:orders.receive.all")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() =>
                  setEntries((current) =>
                    Object.fromEntries(
                      Object.entries(current).map(([lineId, entry]) => [
                        lineId,
                        { ...entry, quantity: "" },
                      ]),
                    ),
                  )
                }
              >
                {t("purchasing:orders.receive.none")}
              </Button>
            </div>
          </div>
          <ul className="divide-y divide-border/60 rounded-md border border-border">
            {lines.map((line) => {
              const name = lineTitle(line);
              return (
                <li
                  key={line.id}
                  className={cn(
                    "grid gap-2 px-3 py-2.5 sm:items-center sm:gap-3",
                    placed
                      ? "sm:grid-cols-[minmax(0,1fr)_9rem_11rem]"
                      : "sm:grid-cols-[minmax(0,1fr)_9rem]",
                  )}
                >
                  <div className="min-w-0">
                    <p className="break-words font-medium text-sm">{name}</p>
                    <p className="text-muted-foreground text-xs">
                      {line.item && (
                        <span className="font-mono">{line.item.number}</span>
                      )}
                      {line.item && " · "}
                      {t("purchasing:orders.receive.toCome", {
                        quantity: quantity(
                          line.outstandingQuantity,
                          line.unitCode,
                        ),
                        ordered: quantity(line.quantity, line.unitCode),
                      })}
                    </p>
                  </div>
                  <QuantityInput
                    label={t("purchasing:orders.receive.quantityOf", { name })}
                    value={typed(line)}
                    unitCode={line.unitCode}
                    placeholder="0"
                    invalid={
                      typed(line) !== "" && !isQuantity(typed(line), true)
                    }
                    onChange={(value) => change(line.id, { quantity: value })}
                  />
                  {order.inventoryOn && line.item ? (
                    <BinPicker
                      workspaceId={workspaceId}
                      siteId={site}
                      itemId={line.item.id}
                      unitCode={line.item.unitCode}
                      label={t("purchasing:orders.receive.locationOf", {
                        name,
                      })}
                      noneLabel={t("purchasing:orders.receive.usualLocation")}
                      value={entries[line.id]?.binId ?? null}
                      onChange={(binId) => change(line.id, { binId })}
                    />
                  ) : (
                    placed && <span className="hidden sm:block" />
                  )}
                  {order.inventoryOn &&
                    line.item &&
                    isQuantity(typed(line)) && (
                      <div className="sm:col-span-full empty:hidden">
                        <LotLinesField
                          workspaceId={workspaceId}
                          itemId={line.item.id}
                          siteId={site}
                          direction="in"
                          quantity={inItemUnit(line, typed(line))}
                          value={lotsOf(line)}
                          onChange={(lots) => change(line.id, { lots })}
                        />
                      </div>
                    )}
                </li>
              );
            })}
          </ul>
        </fieldset>
        <FormField
          id={id("notes")}
          label={t("purchasing:orders.receive.notes")}
        >
          <Textarea
            id={id("notes")}
            rows={2}
            maxLength={5_000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </FormField>
        {maySavePrices && (
          <label
            htmlFor={id("save-prices")}
            className="flex w-fit items-center gap-2 text-sm"
          >
            <Checkbox
              id={id("save-prices")}
              checked={savePrices}
              onCheckedChange={(checked) => setSavePrices(checked === true)}
            />
            {t("purchasing:orders.receive.savePrices")}
          </label>
        )}
      </FormDialog>
      <PreflightDialog {...guarded.dialogProps} describe={describe} />
    </>
  );
}

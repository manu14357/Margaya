import { multiplyDecimal, roundDecimal } from "@margaya/apps";
import { Split, X } from "lucide-react";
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
import { sendStockOrQueue } from "@/lib/offline-tasks/stock";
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

/** Locations or lots one line can arrive in at once. */
const MAX_PARTS = 10;

const emptyPart = (): Entry => ({ quantity: "", binId: null, lots: [] });

/** What is still to come, as the first suggestion. */
const everything = (lines: readonly OrderLine[]) =>
  Object.fromEntries(
    lines.map((line) => [
      line.id,
      [
        {
          quantity: trimZeros(line.outstandingQuantity),
          binId: null,
          lots: [],
        } as Entry,
      ],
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
  // Each line arrives in one part or more: a part per location or lot.
  const [entries, setEntries] = useState<Record<string, Entry[]>>({});
  const [siteId, setSiteId] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  // Off by default: a receipt changes no price list unless asked.
  const [savePrices, setSavePrices] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const permissions = useWorkspacePermission();
  // Null: saved on this device, booked once the connection is back.
  const guarded = useGuardedSave<Receipt | null>((caught) =>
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
  const partsOf = (line: OrderLine) => entries[line.id] ?? [emptyPart()];
  const change = (lineId: string, index: number, patch: Partial<Entry>) =>
    setEntries((current) => ({
      ...current,
      [lineId]: (current[lineId] ?? [emptyPart()]).map((part, at) =>
        at === index ? { ...part, ...patch } : part,
      ),
    }));
  const split = (lineId: string) =>
    setEntries((current) => ({
      ...current,
      [lineId]: [...(current[lineId] ?? [emptyPart()]), emptyPart()],
    }));
  const unsplit = (lineId: string, index: number) =>
    setEntries((current) => ({
      ...current,
      [lineId]: (current[lineId] ?? []).filter((_, at) => at !== index),
    }));
  // Only items are put away somewhere; text lines need no second column.
  const placed = order.inventoryOn && lines.some((line) => line.item);
  const parts = lines.flatMap((line) =>
    partsOf(line).map((part) => ({ line, part })),
  );
  const arriving = parts.filter(({ part }) => isQuantity(part.quantity));
  const wrong = parts.some(
    ({ part }) => part.quantity !== "" && !isQuantity(part.quantity, true),
  );
  const unnamed = arriving.some(
    ({ line, part }) =>
      part.lots.length > 0 &&
      !lotsComplete(inItemUnit(line, part.quantity), part.lots, "in"),
  );
  const ready = Boolean(site) && arriving.length > 0 && !wrong && !unnamed;
  // Offered to who may change the order and the supplier's price list, when
  // a line arriving has an item and a price.
  const maySavePrices =
    permissions.canUpdatePurchaseOrders() &&
    permissions.canUpdateSuppliers() &&
    arriving.some(
      ({ line }) => line.item && line.unitPrice && Number(line.unitPrice) > 0,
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
      lines: arriving.map(({ line, part }) => ({
        lineId: line.id,
        quantity: part.quantity,
        binId: part.binId,
        ...(part.lots.length > 0 ? { lots: lotInputs(part.lots) } : {}),
      })),
      ...(maySavePrices && savePrices ? { savePrices: true } : {}),
    };
    const run = guarded.save(async (acknowledgedWarnings) => {
      const sent = await sendStockOrQueue<"stock.receipt", Receipt>({
        kind: "stock.receipt",
        summary: t("purchasing:orders.receive.title", { number: order.number }),
        payload: {
          workspaceId,
          orderId: order.id,
          input: { ...what, acknowledgedWarnings },
        },
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
        send: (input) => receive.mutateAsync(input),
      });
      toast.success(
        sent.queued
          ? t("inventory:savedOnDevice")
          : t("purchasing:orders.toast.received", {
              number: sent.data.number,
            }),
      );
      onOpenChange(false);
      return sent.data;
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
                    Object.entries(current).map(([lineId, list]) => [
                      lineId,
                      list.map((part) => ({ ...part, binId: null })),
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
                      Object.entries(current).map(([lineId, list]) => [
                        lineId,
                        list.map((part) => ({ ...part, quantity: "" })),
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
              const own = partsOf(line);
              // Split into parts: each its own location and lots.
              const canSplit = order.inventoryOn && Boolean(line.item);
              return (
                <li key={line.id} className="space-y-2 px-3 py-2.5">
                  {own.map((part, index) => (
                    <div
                      // biome-ignore lint/suspicious/noArrayIndexKey: parts have no id; they are only added at the end or removed
                      key={index}
                      className={cn(
                        "grid gap-2 sm:items-center sm:gap-3",
                        placed
                          ? "sm:grid-cols-[minmax(0,1fr)_9rem_11rem]"
                          : "sm:grid-cols-[minmax(0,1fr)_9rem]",
                      )}
                    >
                      {index === 0 ? (
                        <div className="min-w-0">
                          <p className="break-words font-medium text-sm">
                            {name}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            {line.item && (
                              <span className="font-mono">
                                {line.item.number}
                              </span>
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
                      ) : (
                        <div className="flex min-w-0 items-center justify-between gap-2 sm:justify-end">
                          <span className="text-muted-foreground text-xs">
                            {t("purchasing:orders.receive.part", {
                              number: index + 1,
                            })}
                          </span>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t(
                              "purchasing:orders.receive.removePart",
                              { name, number: index + 1 },
                            )}
                            onClick={() => unsplit(line.id, index)}
                          >
                            <X aria-hidden />
                          </Button>
                        </div>
                      )}
                      <QuantityInput
                        label={
                          index === 0
                            ? t("purchasing:orders.receive.quantityOf", {
                                name,
                              })
                            : t("purchasing:orders.receive.partQuantityOf", {
                                name,
                                number: index + 1,
                              })
                        }
                        value={part.quantity}
                        unitCode={line.unitCode}
                        placeholder="0"
                        invalid={
                          part.quantity !== "" &&
                          !isQuantity(part.quantity, true)
                        }
                        onChange={(value) =>
                          change(line.id, index, { quantity: value })
                        }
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
                          noneLabel={t(
                            "purchasing:orders.receive.usualLocation",
                          )}
                          value={part.binId}
                          onChange={(binId) =>
                            change(line.id, index, { binId })
                          }
                        />
                      ) : (
                        placed && <span className="hidden sm:block" />
                      )}
                      {order.inventoryOn &&
                        line.item &&
                        isQuantity(part.quantity) && (
                          <div className="sm:col-span-full empty:hidden">
                            <LotLinesField
                              workspaceId={workspaceId}
                              itemId={line.item.id}
                              siteId={site}
                              direction="in"
                              quantity={inItemUnit(line, part.quantity)}
                              value={part.lots}
                              onChange={(lots) =>
                                change(line.id, index, { lots })
                              }
                            />
                          </div>
                        )}
                    </div>
                  ))}
                  {canSplit && own.length < MAX_PARTS && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => split(line.id)}
                    >
                      <Split aria-hidden />
                      {t("purchasing:orders.receive.split")}
                    </Button>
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

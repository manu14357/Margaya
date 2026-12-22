import { compareDecimal } from "@margaya/apps";
import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { PreflightDialog } from "@/components/app-record/preflight-dialog";
import { useAskedSave } from "@/components/customers/customer-ui";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import {
  BinPicker,
  QuantityInput,
  SitePicker,
} from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  type LotLine,
  LotLinesField,
  lotInputs,
  lotsComplete,
} from "@/components/lots/lot-fields";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { trimZeros } from "@/components/purchasing/quote-ui";
import {
  type Incoterm,
  IncotermSelect,
} from "@/components/purchasing/shipping-terms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type {
  SalesOrder,
  SalesOrderLine,
  SalesShipment,
} from "@/fetchers/sales/orders";
import type { SalesOrderMutations } from "@/hooks/mutations/sales/use-sales-order-mutations";
import { useSites } from "@/hooks/queries/site/use-sites";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { lineName, useSalesOrderError, useSalesOrderProblem } from "./order-ui";

type Entry = {
  quantity: string;
  binId: string | null;
  /** Batches or serial numbers; empty for an item without them. */
  lots: LotLine[];
};

/**
 * What is still to ship. With `stockKnown` (the stock was counted at the
 * site the shipment leaves from), no more than is there: nothing when the
 * shelf is empty. The API's preflight still checks either way.
 */
const everything = (lines: readonly SalesOrderLine[], stockKnown = false) =>
  Object.fromEntries(
    lines.map((line) => {
      const available = stockKnown ? line.availableQuantity : null;
      const quantity =
        available === null ||
        compareDecimal(line.toShipQuantity, available) <= 0
          ? line.toShipQuantity
          : compareDecimal(available, "0") > 0
            ? available
            : "";
      return [
        line.id,
        { quantity: trimZeros(quantity), binId: null, lots: [] } as Entry,
      ];
    }),
  );

/**
 * Sends goods to the customer: everything at first, changed line by line
 * when only a part leaves. The API decides whether the stock is there and
 * how much may leave over the ordered quantity.
 */
export function SalesOrderShipDialog({
  workspaceId,
  order,
  ship,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: SalesOrder;
  ship: SalesOrderMutations["ship"];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const quantity = useFormatQuantity();
  const describe = useSalesOrderProblem();
  const explain = useSalesOrderError();
  const sites = useSites(workspaceId);
  // The lines as they were when the dialog opened: typing is never lost.
  const [lines, setLines] = useState<SalesOrderLine[]>([]);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [siteId, setSiteId] = useState<string | null>(null);
  const [date, setDate] = useState("");
  const [method, setMethod] = useState("");
  const [incoterm, setIncoterm] = useState<Incoterm | null>(null);
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const asked = useAskedSave<SalesShipment>((caught) =>
    setError(explain(caught)),
  );
  // Sent again it ships nothing more; a changed quantity is another shipment.
  const submission = useSubmissionKey();
  const saving = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    const waiting = order.lines.filter((line) => !line.shipped);
    submission.settle();
    setLines(waiting);
    // The line's stock is the order's site's, or every site's when it has
    // none: the dialog's site when it starts there, or when there is one.
    const sitesNow = (sites.data ?? []).filter((site) => !site.archivedAt);
    setEntries(
      everything(waiting, Boolean(order.site) || sitesNow.length === 1),
    );
    setSiteId(order.site?.id ?? null);
    setDate("");
    // The order's shipping terms, which this shipment may change.
    setMethod(order.shippingMethod ?? "");
    setIncoterm(order.incoterm as Incoterm | null);
    setCarrier(order.carrier ?? "");
    setTracking("");
    setNotes("");
    setError(null);
  }, [open]);

  const live = (sites.data ?? []).filter((site) => !site.archivedAt);
  const site = siteId ?? (live.length === 1 ? (live[0]?.id ?? null) : null);
  const change = (lineId: string, patch: Partial<Entry>) =>
    setEntries((current) => ({
      ...current,
      [lineId]: { ...(current[lineId] as Entry), ...patch },
    }));
  // Only items are kept somewhere; text lines need no second column.
  const placed = order.inventoryOn && lines.some((line) => line.item);
  const typed = (line: SalesOrderLine) => entries[line.id]?.quantity ?? "";
  const leaving = lines.filter((line) => isQuantity(typed(line)));
  const wrong = lines.some(
    (line) => typed(line) !== "" && !isQuantity(typed(line), true),
  );
  const lotsOf = (line: SalesOrderLine) => entries[line.id]?.lots ?? [];
  const unnamed = leaving.some(
    (line) =>
      lotsOf(line).length > 0 &&
      !lotsComplete(typed(line), lotsOf(line), "out"),
  );
  // A site matters only when the shipment moves stock.
  const ready =
    (Boolean(site) || !order.inventoryOn) &&
    leaving.length > 0 &&
    !wrong &&
    !unnamed;

  const submit = () => {
    if (!ready) return;
    setError(null);
    // A second press while the first is running, or asks its question.
    if (saving.current) return;
    saving.current = true;
    const what = {
      ...(site ? { siteId: site } : {}),
      ...(date ? { postingDate: date } : {}),
      shippingMethod: orNull(method),
      incoterm,
      carrier: orNull(carrier),
      trackingNumber: orNull(tracking),
      notes: orNull(notes),
      lines: leaving.map((line) => ({
        lineId: line.id,
        quantity: typed(line),
        binId: entries[line.id]?.binId ?? null,
        ...(lotsOf(line).length > 0 ? { lots: lotInputs(lotsOf(line)) } : {}),
      })),
    };
    const run = asked.save(async (acknowledgedWarnings) => {
      const shipment = await ship.mutateAsync({
        ...what,
        acknowledgedWarnings,
        idempotencyKey: submission.keyFor(JSON.stringify(what)),
      });
      toast.success(
        t("sales:orders.toast.shipped", { number: shipment.number }),
      );
      onOpenChange(false);
      return shipment;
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
        title={t("sales:orders.ship.title", { number: order.number })}
        description={
          order.inventoryOn
            ? t("sales:orders.ship.description")
            : t("sales:orders.ship.descriptionCount")
        }
        submitLabel={t("sales:orders.ship.submit")}
        submitDisabled={!ready}
        pending={ship.isPending}
        error={error}
        onSubmit={submit}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("site")}
            label={t("sales:orders.fields.site")}
            hint={
              order.inventoryOn && sites.data && live.length === 0
                ? t("sales:orders.ship.noSites")
                : undefined
            }
          >
            <SitePicker
              id={id("site")}
              workspaceId={workspaceId}
              value={site}
              onChange={(next) => {
                setSiteId(next);
                // A location and its lots belong to one site.
                setEntries((current) =>
                  Object.fromEntries(
                    Object.entries(current).map(([lineId, entry]) => [
                      lineId,
                      { ...entry, binId: null, lots: [] },
                    ]),
                  ),
                );
              }}
            />
          </FormField>
          <FormField
            id={id("date")}
            label={t("sales:orders.ship.date")}
            hint={t("sales:orders.ship.dateHint")}
          >
            <Input
              id={id("date")}
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
            />
          </FormField>
          <FormField
            id={id("shipping-method")}
            label={t("purchasing:shipping.method")}
          >
            <Input
              id={id("shipping-method")}
              value={method}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => setMethod(event.target.value)}
            />
          </FormField>
          <FormField
            id={id("incoterm")}
            label={t("purchasing:shipping.incoterm")}
          >
            <IncotermSelect
              id={id("incoterm")}
              value={incoterm}
              onChange={setIncoterm}
            />
          </FormField>
          <FormField id={id("carrier")} label={t("sales:orders.ship.carrier")}>
            <Input
              id={id("carrier")}
              value={carrier}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => setCarrier(event.target.value)}
            />
          </FormField>
          <FormField
            id={id("tracking")}
            label={t("sales:orders.ship.tracking")}
          >
            <Input
              id={id("tracking")}
              value={tracking}
              maxLength={200}
              autoComplete="off"
              onChange={(event) => setTracking(event.target.value)}
            />
          </FormField>
        </div>
        <fieldset className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <legend className="float-left font-medium text-sm">
              {t("sales:orders.ship.lines")}
            </legend>
            <div className="flex gap-1 pointer-coarse:gap-2">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                onClick={() => setEntries(everything(lines))}
              >
                {t("sales:orders.ship.all")}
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
                {t("sales:orders.ship.none")}
              </Button>
            </div>
          </div>
          <ul className="divide-y divide-border/60 rounded-md border border-border">
            {lines.map((line) => {
              const name = lineName(line);
              const binId = entries[line.id]?.binId ?? null;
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
                      {[
                        line.item?.number,
                        t("sales:orders.ship.toShipOf", {
                          quantity: quantity(
                            line.toShipQuantity,
                            line.unitCode,
                          ),
                          ordered: quantity(line.quantity, line.unitCode),
                        }),
                        line.availableQuantity !== null &&
                          t("sales:orders.lines.available", {
                            quantity: quantity(
                              line.availableQuantity,
                              line.unitCode,
                            ),
                          }),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  </div>
                  <QuantityInput
                    label={t("sales:orders.ship.quantityOf", { name })}
                    value={typed(line)}
                    unitCode={line.unitCode ?? ""}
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
                      label={t("sales:orders.ship.locationOf", { name })}
                      noneLabel={t("sales:orders.ship.usualLocation")}
                      value={binId}
                      // The lots chosen were in the old location.
                      onChange={(next) =>
                        change(line.id, { binId: next, lots: [] })
                      }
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
                          binId={binId}
                          direction="out"
                          quantity={typed(line)}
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
          label={t("sales:orders.ship.notes")}
          hint={t("sales:orders.ship.notesHint")}
        >
          <Textarea
            id={id("notes")}
            rows={2}
            maxLength={5_000}
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
          />
        </FormField>
      </FormDialog>
      <PreflightDialog {...asked.dialogProps} describe={describe} />
    </>
  );
}

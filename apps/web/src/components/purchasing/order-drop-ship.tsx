import { Link } from "@tanstack/react-router";
import { Truck } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import {
  inventoryErrorText,
  useSubmissionKey,
} from "@/components/inventory/count-errors";
import { useDescribeStockProblem } from "@/components/inventory/document-labels";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { PurchaseOrderDropShips } from "@/fetchers/drop-ship";
import type { Order } from "@/fetchers/purchasing/orders";
import { useReceiveDropShip } from "@/hooks/queries/use-drop-ships";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";

// "Record drop shipment": the supplier shipped straight to the customer.
// Books this order's receipt and the sales order's shipment together; no
// stock moves through your bins. Voiding either document voids both.

type OrderLine = Order["lines"][number];

/** The order's drop-ship lines, each with its sales order. */
export function PurchaseOrderDropShipSection({
  workspaceId,
  order,
  dropShips,
  receiveOpen,
  onReceiveOpenChange,
}: {
  workspaceId: string;
  order: Order;
  dropShips: PurchaseOrderDropShips | undefined;
  receiveOpen: boolean;
  onReceiveOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  if (!dropShips || dropShips.lines.length === 0) return null;
  const byId = new Map(order.lines.map((line) => [line.id, line]));
  const waiting = order.lines.filter(
    (line) =>
      dropShips.lines.some((entry) => entry.lineId === line.id) &&
      !line.shortClosedAt &&
      Number(line.outstandingQuantity) > 0,
  );
  const mayReceive = dropShips.canReceive && waiting.length > 0;

  return (
    <RecordSection
      id="purchase-order-drop-ships"
      title={t("purchasing:dropShip.title")}
      actions={
        mayReceive && (
          <Button
            variant="outline"
            size="xs"
            onClick={() => onReceiveOpenChange(true)}
          >
            <Truck aria-hidden />
            {t("purchasing:dropShip.record")}
          </Button>
        )
      }
    >
      <p className="text-muted-foreground text-sm">
        {t("purchasing:dropShip.explain")}
      </p>
      <SectionList>
        {dropShips.lines.map((entry) => {
          const line = byId.get(entry.lineId);
          return (
            <li
              key={entry.lineId}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 break-words">
                {line?.description}
              </span>
              {entry.salesOrderId && entry.salesOrderNumber ? (
                <Link
                  to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
                  params={{ workspaceId, orderId: entry.salesOrderId }}
                  className="font-mono text-xs underline-offset-4 hover:underline"
                >
                  {entry.salesOrderNumber}
                </Link>
              ) : (
                <span className="text-muted-foreground text-xs">
                  {t("purchasing:dropShip.salesOrderHidden")}
                </span>
              )}
              {line && (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {t("purchasing:dropShip.received", {
                    received: format(line.receivedQuantity, line.unitCode),
                    ordered: format(line.quantity, line.unitCode),
                  })}
                </span>
              )}
            </li>
          );
        })}
      </SectionList>
      {mayReceive && (
        <ReceiveDropShipDialog
          workspaceId={workspaceId}
          order={order}
          lines={waiting}
          open={receiveOpen}
          onOpenChange={onReceiveOpenChange}
        />
      )}
    </RecordSection>
  );
}

function ReceiveDropShipDialog({
  workspaceId,
  order,
  lines,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: Order;
  lines: OrderLine[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const receive = useReceiveDropShip(workspaceId, order.id);
  const describe = useDescribeStockProblem();
  const preflight = usePreflight<true>();
  const submission = useSubmissionKey();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [reference, setReference] = useState("");
  const [carrier, setCarrier] = useState("");
  const [tracking, setTracking] = useState("");
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setQuantities(
      Object.fromEntries(
        lines.map((line) => [line.id, line.outstandingQuantity]),
      ),
    );
    setReference("");
    setCarrier("");
    setTracking("");
    setError(null);
  }, [open]);

  const chosen = Object.entries(quantities).filter(
    ([, quantity]) => quantity.trim() !== "" && Number(quantity) > 0,
  );
  const ready =
    chosen.length > 0 && chosen.every(([, quantity]) => isQuantity(quantity));

  const submit = () => {
    setError(null);
    const content = {
      lines: chosen.map(([lineId, quantity]) => ({ lineId, quantity })),
      reference: orNull(reference),
      carrier: orNull(carrier),
      trackingNumber: orNull(tracking),
    };
    const idempotencyKey = submission.keyFor(JSON.stringify(content));
    void preflight
      .run(async (acknowledgedWarnings) => {
        try {
          const done = await receive.mutateAsync({
            ...content,
            acknowledgedWarnings,
            idempotencyKey,
          });
          submission.settle();
          toast.success(
            t("purchasing:dropShip.recorded", {
              receipt: done.receipt.number,
              shipment: done.shipments.map((one) => one.number).join(", "),
            }),
          );
          onOpenChange(false);
          return true as const;
        } catch (caught) {
          submission.settle(caught);
          if (!readPreflight(caught)) {
            setError(
              inventoryErrorText(caught, t("purchasing:dropShip.failed")),
            );
          }
          throw caught;
        }
      })
      .catch(() => undefined);
  };

  return (
    <>
      <FormDialog
        className="sm:max-w-xl"
        open={open}
        onOpenChange={onOpenChange}
        title={t("purchasing:dropShip.dialogTitle")}
        description={t("purchasing:dropShip.dialogDescription")}
        submitLabel={t("purchasing:dropShip.record")}
        submitDisabled={!ready}
        pending={preflight.pending}
        error={error}
        onSubmit={submit}
      >
        <ul className="divide-y divide-border/60 rounded-lg border border-border">
          {lines.map((line) => (
            <li
              key={line.id}
              className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1 break-words">
                {line.description}
              </span>
              <QuantityInput
                className="w-32"
                label={t("purchasing:dropShip.quantityFor", {
                  name: line.description,
                })}
                value={quantities[line.id] ?? ""}
                unitCode={line.unitCode}
                onChange={(value) =>
                  setQuantities((current) => ({ ...current, [line.id]: value }))
                }
              />
            </li>
          ))}
        </ul>
        <FormField
          id={id("reference")}
          label={t("purchasing:dropShip.reference")}
        >
          <Input
            id={id("reference")}
            maxLength={200}
            autoComplete="off"
            value={reference}
            onChange={(event) => setReference(event.target.value)}
          />
        </FormField>
        <div className="grid gap-4 sm:grid-cols-2">
          <FormField
            id={id("carrier")}
            label={t("purchasing:dropShip.carrier")}
          >
            <Input
              id={id("carrier")}
              maxLength={200}
              autoComplete="off"
              value={carrier}
              onChange={(event) => setCarrier(event.target.value)}
            />
          </FormField>
          <FormField
            id={id("tracking")}
            label={t("purchasing:dropShip.trackingNumber")}
          >
            <Input
              id={id("tracking")}
              maxLength={200}
              autoComplete="off"
              value={tracking}
              onChange={(event) => setTracking(event.target.value)}
            />
          </FormField>
        </div>
      </FormDialog>
      <PreflightDialog {...preflight.dialogProps} describe={describe} />
    </>
  );
}

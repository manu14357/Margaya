import { addDecimal, compareDecimal, multiplyDecimal } from "@margaya/apps";
import { Link, useNavigate } from "@tanstack/react-router";
import { Truck } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { inventoryErrorText } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import {
  RecordSection,
  SectionList,
} from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { SupplierPicker } from "@/components/purchasing/supplier-picker";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import type { SalesOrder, SalesOrderLine } from "@/fetchers/sales/orders";
import {
  useCreateDropShip,
  useSalesOrderDropShips,
} from "@/hooks/queries/use-drop-ships";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { toast } from "@/lib/toast";
import { can, lineName } from "./order-ui";

// "Ship from supplier": item lines the supplier ships straight to the
// customer. The purchase order is drafted here; receiving it on the
// purchase order ships the lines. Batch and serial items ship from stock.

/**
 * What is neither shipped nor on a drop shipment, as an exact decimal: in
 * floats 0.3 - 0.1 is 0.19999999999999998, which no quantity field takes.
 */
const leftToShip = (line: SalesOrderLine, outstanding = "0") =>
  addDecimal(
    line.quantity,
    multiplyDecimal(addDecimal(line.shippedQuantity, outstanding), "-1"),
  );

const shippable = (line: SalesOrderLine, outstanding?: string) =>
  line.kind === "item" &&
  line.item !== null &&
  line.item.tracking !== "batch" &&
  line.item.tracking !== "serial" &&
  !line.closedShortAt &&
  compareDecimal(leftToShip(line, outstanding), "0") > 0;

export function SalesOrderDropShipSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: SalesOrder;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const apps = useWorkspaceApps(workspaceId);
  const on = apps.isEnabled("purchasing");
  const query = useSalesOrderDropShips(workspaceId, order.id, on);
  const [open, setOpen] = useState(false);
  if (!on || !query.data) return null;
  const { lines, canCreate, canReadPurchaseOrders } = query.data;
  const outstanding = new Map<string, string>();
  for (const line of lines) {
    outstanding.set(
      line.salesLineId,
      addDecimal(outstanding.get(line.salesLineId) ?? "0", line.outstanding),
    );
  }
  const candidates = order.lines.filter((line) =>
    shippable(line, outstanding.get(line.id)),
  );
  const mayCreate = canCreate && can(order, "ship") && candidates.length > 0;
  if (lines.length === 0 && !mayCreate) return null;
  const byId = new Map(order.lines.map((line) => [line.id, line]));

  return (
    <RecordSection
      id="sales-order-drop-ships"
      title={t("sales:orders.dropShip.title")}
      actions={
        mayCreate && (
          <Button variant="outline" size="xs" onClick={() => setOpen(true)}>
            <Truck aria-hidden />
            {t("sales:orders.dropShip.action")}
          </Button>
        )
      }
    >
      {lines.length === 0 ? (
        <p className="text-muted-foreground text-sm">
          {t("sales:orders.dropShip.empty")}
        </p>
      ) : (
        <SectionList>
          {lines.map((line, index) => {
            const salesLine = byId.get(line.salesLineId);
            const unit = salesLine?.item?.unitCode;
            return (
              <li
                // biome-ignore lint/suspicious/noArrayIndexKey: a hidden purchase order has no id, and the rows hold no state
                key={`${line.salesLineId}-${index}`}
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-2 text-sm"
              >
                <span className="min-w-0 flex-1 break-words">
                  {salesLine ? lineName(salesLine) : ""}
                </span>
                {line.orderId ? (
                  <Link
                    to="/dashboard/workspace/$workspaceId/purchasing/orders/$orderId"
                    params={{ workspaceId, orderId: line.orderId }}
                    className="font-mono text-xs underline-offset-4 hover:underline"
                  >
                    {line.orderNumber}
                  </Link>
                ) : (
                  <span className="text-muted-foreground text-xs">
                    {t("sales:orders.dropShip.orderHidden")}
                  </span>
                )}
                <span className="text-muted-foreground text-xs tabular-nums">
                  {Number(line.outstanding) > 0
                    ? t("sales:orders.dropShip.outstanding", {
                        quantity: format(line.outstanding, unit),
                      })
                    : t("sales:orders.dropShip.done")}
                </span>
              </li>
            );
          })}
        </SectionList>
      )}
      {mayCreate && (
        <DropShipDialog
          workspaceId={workspaceId}
          order={order}
          candidates={candidates}
          outstanding={outstanding}
          canOpenOrder={canReadPurchaseOrders}
          open={open}
          onOpenChange={setOpen}
        />
      )}
    </RecordSection>
  );
}

function DropShipDialog({
  workspaceId,
  order,
  candidates,
  outstanding,
  canOpenOrder,
  open,
  onOpenChange,
}: {
  workspaceId: string;
  order: SalesOrder;
  candidates: SalesOrderLine[];
  outstanding: Map<string, string>;
  canOpenOrder: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { t } = useTranslation();
  const baseId = useId();
  const id = (field: string) => `${baseId}-${field}`;
  const format = useFormatQuantity();
  const navigate = useNavigate();
  const create = useCreateDropShip(workspaceId, order.id);
  const left = (line: SalesOrderLine) =>
    leftToShip(line, outstanding.get(line.id));
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: filled when the dialog opens
  useEffect(() => {
    if (!open) return;
    setSupplierId(null);
    setChosen(
      candidates.length === 1 && candidates[0]
        ? { [candidates[0].id]: left(candidates[0]) }
        : {},
    );
    setError(null);
  }, [open]);

  const picked = Object.entries(chosen);
  const ready =
    supplierId !== null &&
    picked.length > 0 &&
    picked.every(([lineId, quantity]) => {
      const line = candidates.find((one) => one.id === lineId);
      return (
        line &&
        isQuantity(quantity) &&
        compareDecimal(quantity, left(line)) <= 0
      );
    });

  const submit = () => {
    if (!supplierId) return;
    setError(null);
    create.mutate(
      {
        supplierId,
        lines: picked.map(([lineId, quantity]) => ({ lineId, quantity })),
      },
      {
        onSuccess: (made) => {
          toast.success(
            t("sales:orders.dropShip.created", { number: made.number }),
          );
          onOpenChange(false);
          if (canOpenOrder) {
            void navigate({
              to: "/dashboard/workspace/$workspaceId/purchasing/orders/$orderId",
              params: { workspaceId, orderId: made.purchaseOrderId },
            });
          }
        },
        onError: (caught) =>
          setError(
            inventoryErrorText(caught, t("sales:orders.dropShip.failed")),
          ),
      },
    );
  };

  return (
    <FormDialog
      className="sm:max-w-xl"
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:orders.dropShip.dialogTitle")}
      description={t("sales:orders.dropShip.dialogDescription", {
        customer: order.customer.name,
      })}
      submitLabel={t("sales:orders.dropShip.submit")}
      submitDisabled={!ready}
      pending={create.isPending}
      error={error}
      onSubmit={submit}
    >
      <FormField
        id={id("supplier")}
        label={t("sales:orders.dropShip.supplier")}
      >
        <SupplierPicker
          id={id("supplier")}
          workspaceId={workspaceId}
          value={supplierId}
          onChange={(next) => setSupplierId(next)}
        />
      </FormField>
      <fieldset className="min-w-0 space-y-2">
        <legend className="mb-1.5 font-medium text-sm">
          {t("sales:orders.dropShip.lines")}
        </legend>
        <ul className="divide-y divide-border/60 rounded-lg border border-border">
          {candidates.map((line) => {
            const on = line.id in chosen;
            const unit = line.item?.unitCode;
            return (
              <li
                key={line.id}
                className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2 text-sm">
                  <Checkbox
                    id={id(`line-${line.id}`)}
                    checked={on}
                    onCheckedChange={(checked) =>
                      setChosen((current) => {
                        const next = { ...current };
                        if (checked) next[line.id] = left(line);
                        else delete next[line.id];
                        return next;
                      })
                    }
                  />
                  <label
                    htmlFor={id(`line-${line.id}`)}
                    className="min-w-0 break-words"
                  >
                    {lineName(line)}
                    <span className="block text-muted-foreground text-xs">
                      {t("sales:orders.dropShip.left", {
                        quantity: format(left(line), unit),
                      })}
                    </span>
                  </label>
                </div>
                {on && (
                  <QuantityInput
                    className="w-32"
                    label={t("sales:orders.dropShip.quantityFor", {
                      name: lineName(line),
                    })}
                    value={chosen[line.id] ?? ""}
                    unitCode={unit}
                    onChange={(value) =>
                      setChosen((current) => ({ ...current, [line.id]: value }))
                    }
                  />
                )}
              </li>
            );
          })}
        </ul>
        <p className="text-muted-foreground text-xs">
          {t("sales:orders.dropShip.hint")}
        </p>
      </fieldset>
    </FormDialog>
  );
}

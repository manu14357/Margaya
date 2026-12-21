import { addDecimal, compareDecimal } from "@margaya/apps";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { OptionSelect } from "@/components/maintenance/maintenance-common";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import type {
  WorkOrder,
  WorkOrderOperation,
} from "@/fetchers/production/work-orders";
import { useApplyRework } from "@/hooks/mutations/production/use-extras-mutations";
import { useWorkOrderMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { useOperationExtras } from "@/hooks/queries/production/use-extras";
import { useProductionReasons } from "@/hooks/queries/production/use-work-orders";
import { toast } from "@/lib/toast";
import { orNull, plain, useOrderError } from "./order-ui";

const less = (from: string, ...amounts: string[]) =>
  amounts.reduce((left, amount) => addDecimal(left, `-${amount}`), from);

/** Pieces of an operation that can still go back, and those reported so. */
export function leftToSendBack(
  operations: readonly Pick<
    WorkOrderOperation,
    "reworkOfId" | "status" | "targetQuantity"
  >[],
  operation: Pick<
    WorkOrderOperation,
    | "id"
    | "targetQuantity"
    | "goodQuantity"
    | "scrappedQuantity"
    | "reworkedQuantity"
  >,
): { left: string; reported: string } {
  const planned = operations
    .filter(
      (one) => one.reworkOfId === operation.id && one.status !== "cancelled",
    )
    .map((one) => one.targetQuantity);
  return {
    left: less(
      operation.targetQuantity,
      operation.goodQuantity,
      operation.scrappedQuantity,
      ...planned,
    ),
    reported: less(operation.reworkedQuantity, ...planned),
  };
}

/**
 * Sends pieces back that are not good yet: they get an operation of their
 * own, and count here once it is done.
 */
export function SendBackDialog({
  workspaceId,
  order,
  operation,
  onClose,
}: {
  workspaceId: string;
  order: WorkOrder;
  operation: WorkOrderOperation | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const explain = useOrderError();
  const submission = useSubmissionKey();
  const { sendBack } = useWorkOrderMutations({
    workspaceId,
    orderId: order.id,
  });
  const reasons = useProductionReasons(workspaceId, "rework", !!operation);
  // The method's rework routings for this operation, when it has any.
  const extras = useOperationExtras(
    workspaceId,
    operation?.id ?? "",
    !!operation,
  );
  const routings = extras.data?.reworks ?? [];
  const [routingId, setRoutingId] = useState<string | null>(null);
  const apply = useApplyRework({
    workspaceId,
    operationId: operation?.id ?? "",
  });
  const [quantity, setQuantity] = useState("");
  const [name, setName] = useState("");
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!operation) return;
    const { reported } = leftToSendBack(order.operations, operation);
    setQuantity(compareDecimal(reported, "0") > 0 ? plain(reported) : "");
    setName(
      t("production:orders.sendBack.defaultName", { name: operation.name }),
    );
    setReasonId(null);
    setNote("");
    setError(null);
    setRoutingId(null);
  }, [operation, t]);

  const active = (reasons.data ?? []).filter((reason) => reason.active);
  const left = operation
    ? leftToSendBack(order.operations, operation).left
    : "0";
  const ready =
    isQuantity(quantity) &&
    compareDecimal(quantity, left) <= 0 &&
    (!!routingId || !!name.trim());

  return (
    <FormDialog
      open={!!operation}
      onOpenChange={(next) => !next && onClose()}
      title={t("production:orders.sendBack.title", {
        name: operation?.name ?? "",
      })}
      description={t("production:orders.sendBack.description")}
      submitLabel={t("production:orders.sendBack.submit")}
      submitDisabled={!ready}
      pending={sendBack.isPending || apply.isPending}
      error={error}
      onSubmit={() => {
        if (!operation) return;
        setError(null);
        if (routingId) {
          const input = {
            reworkId: routingId,
            quantity,
            reasonId,
            note: orNull(note),
          };
          apply.mutate(
            {
              ...input,
              key: submission.keyFor(JSON.stringify([operation.id, input])),
            },
            {
              onSuccess: () => {
                submission.settle();
                toast.success(
                  t("production:orders.sendBack.done", {
                    quantity: format(quantity, order.item.unit),
                  }),
                );
                onClose();
              },
              onError: (caught) => {
                submission.settle(caught);
                setError(explain(caught));
              },
            },
          );
          return;
        }
        const input = {
          quantity,
          name: name.trim(),
          reasonId,
          note: orNull(note),
        };
        sendBack.mutate(
          {
            id: operation.id,
            input: {
              ...input,
              idempotencyKey: submission.keyFor(
                JSON.stringify([operation.id, input]),
              ),
            },
          },
          {
            onSuccess: () => {
              submission.settle();
              toast.success(
                t("production:orders.sendBack.done", {
                  quantity: format(quantity, order.item.unit),
                }),
              );
              onClose();
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <FormField
        id={`${id}-quantity`}
        label={t("production:orders.fields.quantity")}
        hint={t("production:orders.sendBack.upTo", {
          quantity: format(left, order.item.unit),
        })}
      >
        <QuantityInput
          id={`${id}-quantity`}
          autoFocus
          value={quantity}
          onChange={setQuantity}
          unitCode={order.item.unit}
          decimals={order.item.decimals}
        />
      </FormField>
      {routings.length > 0 && (
        <FormField
          id={`${id}-routing`}
          label={t("production:orders.sendBack.routing")}
          hint={
            routingId
              ? routings
                  .find((one) => one.id === routingId)
                  ?.operations.join(" → ")
              : undefined
          }
        >
          <OptionSelect
            id={`${id}-routing`}
            value={routingId}
            onChange={setRoutingId}
            noneLabel={t("production:orders.sendBack.oneOperation")}
            options={routings.map((one) => ({
              value: one.id,
              label: one.name,
            }))}
          />
        </FormField>
      )}
      {!routingId && (
        <FormField
          id={`${id}-name`}
          label={t("production:orders.sendBack.name")}
        >
          <Input
            id={`${id}-name`}
            maxLength={200}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </FormField>
      )}
      {active.length > 0 && (
        <FormField
          id={`${id}-reason`}
          label={t("production:orders.sendBack.reason")}
        >
          <OptionSelect
            id={`${id}-reason`}
            value={reasonId}
            onChange={setReasonId}
            noneLabel={t("production:orders.sendBack.noReason")}
            options={active.map((reason) => ({
              value: reason.id,
              label: reason.name,
            }))}
          />
        </FormField>
      )}
      <FormField id={`${id}-note`} label={t("production:orders.sendBack.note")}>
        <Input
          id={`${id}-note`}
          maxLength={500}
          value={note}
          onChange={(event) => setNote(event.target.value)}
        />
      </FormField>
    </FormDialog>
  );
}

import { addDecimal, compareDecimal } from "@margaya/apps";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  PreflightDialog,
  usePreflight,
} from "@/components/app-record/preflight-dialog";
import { useSubmissionKey } from "@/components/inventory/count-errors";
import { QuantityInput } from "@/components/inventory/pickers";
import { isQuantity, useFormatQuantity } from "@/components/inventory/quantity";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField } from "@/components/purchasing/supplier-ui";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import type {
  StatusAction,
  StatusInput,
  WorkOrder,
} from "@/fetchers/production/work-orders";
import { useWorkOrderMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";
import { readPreflight } from "@/lib/posting/preflight";
import { toast } from "@/lib/toast";
import { OrderEditDialog } from "./order-edit-dialog";
import { StopReasonFields } from "./order-stops-section";
import { can, orNull, plain, useOrderError, useOrderProblem } from "./order-ui";

export type OrderStep =
  | "edit"
  | "pause"
  | "complete"
  | "close"
  | "cancel"
  | "duplicate"
  | "delete";

/**
 * Moves the order on. Every check answers at once: warnings can be accepted
 * in one go, and what blocks says what to do. Render `dialog` once.
 */
export function useOrderMove(workspaceId: string, order: WorkOrder) {
  const { t } = useTranslation();
  const explain = useOrderError();
  const describe = useOrderProblem();
  const { move } = useWorkOrderMutations({ workspaceId, orderId: order.id });
  const preflight = usePreflight<WorkOrder>();
  const submission = useSubmissionKey();
  const [blockedBy, setBlockedBy] = useState<string[]>([]);

  const done: Record<StatusAction, string> = {
    release: t("production:orders.toast.released", { number: order.number }),
    pause: t("production:orders.toast.paused", { number: order.number }),
    resume: t("production:orders.toast.resumed", { number: order.number }),
    complete: t("production:orders.toast.completed", { number: order.number }),
    reopen: t("production:orders.toast.reopened", { number: order.number }),
    close: t("production:orders.toast.closed", { number: order.number }),
    cancel: t("production:orders.toast.cancelled", { number: order.number }),
  };

  const run = (
    action: StatusAction,
    input: StatusInput = {},
    onError: (message: string) => void = (message) => toast.error(message),
    onDone: () => void = () => {},
  ) => {
    const idempotencyKey = submission.keyFor(JSON.stringify([action, input]));
    void preflight
      .run(async (acknowledgedWarnings) => {
        try {
          const next = await move.mutateAsync({
            action,
            input: { ...input, acknowledgedWarnings, idempotencyKey },
          });
          submission.settle();
          toast.success(done[action]);
          onDone();
          return next;
        } catch (caught) {
          const codes = blockingCodes(caught);
          setBlockedBy(codes);
          throw caught;
        }
      })
      .catch((caught) => onError(explain(caught)));
  };

  return {
    run,
    pending: move.isPending,
    /** The codes of what blocked the last try. */
    blockedBy,
    dialog: <PreflightDialog {...preflight.dialogProps} describe={describe} />,
  };
}

function blockingCodes(caught: unknown): string[] {
  const answer = readPreflight(caught);
  return (answer?.problems ?? [])
    .filter((problem) => problem.severity === "block")
    .map((problem) => problem.code);
}

/** What is left to finish; "0" when all of it is. */
export function missingPieces(
  order: Pick<WorkOrder, "quantity" | "completedQuantity">,
): string {
  const left = addDecimal(order.quantity, `-${order.completedQuantity}`);
  return compareDecimal(left, "0") > 0 ? plain(left) : "0";
}

type Move = ReturnType<typeof useOrderMove>;

/** The forms behind the order's buttons. */
export function OrderDialogs({
  workspaceId,
  order,
  move,
  step,
  onStepChange,
}: {
  workspaceId: string;
  order: WorkOrder;
  move: Move;
  step: OrderStep | null;
  onStepChange: (step: OrderStep | null) => void;
}) {
  const props = (name: OrderStep) => ({
    workspaceId,
    order,
    open: step === name,
    onOpenChange: (open: boolean) => onStepChange(open ? name : null),
  });
  return (
    <>
      <OrderEditDialog {...props("edit")} />
      <PauseDialog {...props("pause")} move={move} />
      <CompleteDialog {...props("complete")} move={move} />
      <EndDialog {...props("close")} action="close" move={move} />
      <EndDialog {...props("cancel")} action="cancel" move={move} />
      <DuplicateDialog {...props("duplicate")} />
      <DeleteDialog {...props("delete")} />
      {move.dialog}
    </>
  );
}

type DialogProps = {
  workspaceId: string;
  order: WorkOrder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

const INSTRUCTION_BLOCKS = [
  "instruction_not_started",
  "instruction_not_finished",
];

/** Finishes the order; pieces nobody reported yet can be added right here. */
function CompleteDialog({
  order,
  open,
  onOpenChange,
  move,
}: DialogProps & { move: Move }) {
  const { t } = useTranslation();
  const id = useId();
  const format = useFormatQuantity();
  const [quantity, setQuantity] = useState("");
  const [reason, setReason] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const missing = missingPieces(order);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only on opening
  useEffect(() => {
    if (!open) return;
    // A shop that reports nothing on the way finishes everything here.
    const untouched =
      Number(order.completedQuantity) === 0 &&
      Number(order.scrappedQuantity) === 0;
    setQuantity(untouched ? missing : "");
    setReason("");
    setOverrideReason("");
    setError(null);
  }, [open]);

  const made = addDecimal(
    order.completedQuantity,
    isQuantity(quantity) ? quantity : "0",
  );
  const short = compareDecimal(made, order.quantity) < 0;
  const instructionOpen =
    can(order, "update") &&
    move.blockedBy.some((code) => INSTRUCTION_BLOCKS.includes(code));

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:orders.complete.title", { number: order.number })}
      description={t("production:orders.complete.description", {
        done: format(order.completedQuantity, order.item.unit),
        quantity: format(order.quantity, order.item.unit),
      })}
      submitLabel={t("production:orders.actions.complete")}
      submitDisabled={!!quantity && !isQuantity(quantity, true)}
      pending={move.pending}
      error={error}
      onSubmit={() => {
        setError(null);
        move.run(
          "complete",
          {
            ...(isQuantity(quantity) ? { quantity } : {}),
            shortReason: orNull(reason),
            overrideReason: instructionOpen ? orNull(overrideReason) : null,
          },
          setError,
          () => onOpenChange(false),
        );
      }}
    >
      <FormField
        id={`${id}-quantity`}
        label={t("production:orders.complete.quantity")}
        hint={t("production:orders.complete.quantityHint")}
      >
        <QuantityInput
          id={`${id}-quantity`}
          value={quantity}
          onChange={setQuantity}
          unitCode={order.item.unit}
          decimals={order.item.decimals}
        />
      </FormField>
      {short && (
        <FormField
          id={`${id}-reason`}
          label={t("production:orders.complete.shortReason")}
        >
          <Input
            id={`${id}-reason`}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
      )}
      {instructionOpen && (
        <FormField
          id={`${id}-override`}
          label={t("production:orders.complete.overrideReason")}
          hint={t("production:orders.complete.overrideHint")}
        >
          <Input
            id={`${id}-override`}
            maxLength={500}
            value={overrideReason}
            onChange={(event) => setOverrideReason(event.target.value)}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

/** Stops every timer on the order. A reason is asked for, never waited for. */
function PauseDialog({
  workspaceId,
  order,
  open,
  onOpenChange,
  move,
}: DialogProps & { move: Move }) {
  const { t } = useTranslation();
  const [reasonId, setReasonId] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReasonId(null);
    setNote("");
    setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:orders.pause.title", { number: order.number })}
      description={t("production:orders.pause.description")}
      submitLabel={t("production:orders.actions.pause")}
      pending={move.pending}
      error={error}
      onSubmit={() => {
        setError(null);
        move.run("pause", { reasonId, note: orNull(note) }, setError, () =>
          onOpenChange(false),
        );
      }}
    >
      <StopReasonFields
        workspaceId={workspaceId}
        enabled={open}
        reasonId={reasonId}
        onReason={setReasonId}
        note={note}
        onNote={setNote}
      />
    </FormDialog>
  );
}

/** Closing and cancelling are final, so both say so first. */
function EndDialog({
  order,
  open,
  onOpenChange,
  move,
  action,
}: DialogProps & { move: Move; action: "close" | "cancel" }) {
  const { t } = useTranslation();
  const id = useId();
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open]);
  const closing = action === "close";
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        closing
          ? t("production:orders.close.title", { number: order.number })
          : t("production:orders.cancel.title", { number: order.number })
      }
      description={
        closing
          ? t("production:orders.close.description")
          : t("production:orders.cancel.description")
      }
      dismissLabel={closing ? undefined : t("production:orders.cancel.keep")}
      submitLabel={
        closing
          ? t("production:orders.actions.close")
          : t("production:orders.actions.cancel")
      }
      destructive={!closing}
      pending={move.pending}
      error={error}
      onSubmit={() => {
        setError(null);
        move.run(
          action,
          closing ? {} : { reason: orNull(reason) },
          setError,
          () => onOpenChange(false),
        );
      }}
    >
      {!closing && (
        <FormField
          id={`${id}-reason`}
          label={t("production:orders.cancel.reason")}
        >
          <Textarea
            id={`${id}-reason`}
            maxLength={500}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </FormField>
      )}
    </FormDialog>
  );
}

function DuplicateDialog({
  workspaceId,
  order,
  open,
  onOpenChange,
}: DialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const explain = useOrderError();
  const submission = useSubmissionKey();
  const { duplicate } = useWorkOrderMutations({
    workspaceId,
    orderId: order.id,
  });
  const [quantity, setQuantity] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    setQuantity(plain(order.quantity));
    setDueDate("");
    setError(null);
  }, [open, order.quantity]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:orders.duplicate.title", { number: order.number })}
      description={t("production:orders.duplicate.description")}
      submitLabel={t("production:orders.create.submit")}
      submitDisabled={!isQuantity(quantity)}
      pending={duplicate.isPending}
      error={error}
      onSubmit={() => {
        setError(null);
        const what = { quantity, dueDate: dueDate || null };
        duplicate.mutate(
          { ...what, idempotencyKey: submission.keyFor(JSON.stringify(what)) },
          {
            onSuccess: (created) => {
              submission.settle();
              toast.success(
                t("production:orders.toast.created", {
                  number: created.number,
                }),
              );
              onOpenChange(false);
              void navigate({
                to: "/dashboard/workspace/$workspaceId/production/orders/$orderId",
                params: { workspaceId, orderId: created.id },
              });
            },
            onError: (caught) => setError(explain(caught)),
          },
        );
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id={`${id}-quantity`}
          label={t("production:orders.fields.quantity")}
        >
          <QuantityInput
            id={`${id}-quantity`}
            value={quantity}
            onChange={setQuantity}
            unitCode={order.item.unit}
            decimals={order.item.decimals}
          />
        </FormField>
        <FormField
          id={`${id}-due`}
          label={t("production:orders.fields.dueDate")}
        >
          <Input
            id={`${id}-due`}
            type="date"
            value={dueDate}
            onChange={(event) => setDueDate(event.target.value)}
          />
        </FormField>
      </div>
    </FormDialog>
  );
}

function DeleteDialog({ workspaceId, order, open, onOpenChange }: DialogProps) {
  const { t } = useTranslation();
  const id = useId();
  const navigate = useNavigate();
  const explain = useOrderError();
  const { canDeleteTasks } = useWorkspacePermission();
  const { remove } = useWorkOrderMutations({ workspaceId, orderId: order.id });
  const [withTask, setWithTask] = useState(true);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) setError(null);
  }, [open]);
  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("production:orders.delete.title", { number: order.number })}
      description={t("production:orders.delete.description")}
      submitLabel={t("production:orders.actions.delete")}
      destructive
      pending={remove.isPending}
      error={error}
      onSubmit={() =>
        remove.mutate(withTask && canDeleteTasks() ? "trash" : "keep", {
          onSuccess: () => {
            toast.success(
              t("production:orders.toast.deleted", { number: order.number }),
            );
            void navigate({
              to: "/dashboard/workspace/$workspaceId/production",
              params: { workspaceId },
              search: { tab: "orders" },
            });
          },
          onError: (caught) => setError(explain(caught)),
        })
      }
    >
      {canDeleteTasks() && (
        <label
          htmlFor={`${id}-task`}
          className="flex min-h-8 items-center gap-2 text-sm pointer-coarse:min-h-11"
        >
          <Switch
            id={`${id}-task`}
            checked={withTask}
            onCheckedChange={(checked) => setWithTask(Boolean(checked))}
          />
          {t("production:orders.delete.task", { key: order.task.key })}
        </label>
      )}
    </FormDialog>
  );
}

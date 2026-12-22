import { useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useWorkOrderStatusLabels } from "@/components/production/status";
import { FormDialog } from "@/components/purchasing/quote-forms";
import { FormField, orNull } from "@/components/purchasing/supplier-ui";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { SalesOrder } from "@/fetchers/sales/orders";
import { useWorkspaceApps } from "@/hooks/queries/workspace-app/use-workspace-apps";
import { useWorkspacePermission } from "@/hooks/use-workspace-permission";

type Work = SalesOrder["lines"][number]["work"][number];

export type OpenWork = Work & {
  task: NonNullable<Work["task"]>;
};

// A work order's task title already starts with the order's number.
function withoutLead(title: string, lead: string) {
  return title.startsWith(`${lead} `) ? title.slice(lead.length + 1) : title;
}

/** The order's linked work people still work on, that the reader can see. */
export function openWorkOf(order: Pick<SalesOrder, "lines">): OpenWork[] {
  return order.lines.flatMap((line) =>
    line.work.filter(
      (work): work is OpenWork =>
        work.task !== null && !work.done && !work.cancelled,
    ),
  );
}

/**
 * Cancels the order, with an optional reason, and the linked tasks and work
 * orders the person picks: each one only with its own right (the API checks
 * it again, per project).
 */
export function SalesOrderCancelDialog({
  workspaceId,
  order,
  open,
  onOpenChange,
  pending,
  onSubmit,
}: {
  workspaceId: string;
  order: SalesOrder;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pending: boolean;
  onSubmit: (input: {
    reason: string | null;
    cancelWork: string[];
  }) => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const id = useId();
  const statuses = useWorkOrderStatusLabels();
  const { isEnabled } = useWorkspaceApps(workspaceId);
  const { canCancelWorkOrders, canUpdateTasks, isCheckingPermissions } =
    useWorkspacePermission();
  const [reason, setReason] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const saving = useRef(false);
  const work = openWorkOf(order);

  // biome-ignore lint/correctness/useExhaustiveDependencies: emptied when the dialog opens, not when the order refetches under it
  useEffect(() => {
    if (!open) return;
    setReason("");
    setPicked([]);
  }, [open]);

  const mayCancel = (row: OpenWork) =>
    !isCheckingPermissions &&
    (row.workOrder
      ? isEnabled("production") && canCancelWorkOrders()
      : canUpdateTasks());
  const toggle = (rowId: string, on: boolean) =>
    setPicked((current) =>
      on ? [...current, rowId] : current.filter((one) => one !== rowId),
    );

  return (
    <FormDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("sales:orders.cancel.title", { number: order.number })}
      description={t("sales:orders.cancel.description")}
      submitLabel={t("sales:orders.actions.cancel")}
      dismissLabel={t("sales:orders.cancel.keep")}
      pending={pending}
      error={null}
      onSubmit={() => {
        // A fast second press says the same thing again.
        if (saving.current) return;
        saving.current = true;
        onSubmit({ reason: orNull(reason), cancelWork: picked }).finally(() => {
          saving.current = false;
        });
      }}
    >
      <FormField
        id={`${id}-reason`}
        label={t("purchasing:orders.reasonOptional")}
      >
        <Textarea
          id={`${id}-reason`}
          rows={2}
          maxLength={500}
          autoFocus
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </FormField>
      {work.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-1 font-medium text-sm">
            {t("sales:orders.cancel.workTitle")}
          </legend>
          <p className="text-muted-foreground text-xs">
            {t("sales:orders.cancel.workHint")}
          </p>
          <ul className="flex flex-col divide-y divide-border/60 rounded-md border">
            {work.map((row) => {
              const allowed = mayCancel(row);
              const rowId = `${id}-work-${row.id}`;
              return (
                <li
                  key={row.id}
                  className="flex min-w-0 items-start gap-2 px-3 py-2"
                >
                  <Checkbox
                    id={rowId}
                    className="mt-0.5"
                    checked={picked.includes(row.id)}
                    disabled={!allowed}
                    onCheckedChange={(checked) =>
                      toggle(row.id, checked === true)
                    }
                  />
                  <Label
                    htmlFor={rowId}
                    className="flex min-w-0 flex-col items-start gap-0.5 font-normal leading-5"
                  >
                    <span className="break-words">
                      <span className="font-medium">
                        {row.workOrder?.number ?? row.task.key}
                      </span>{" "}
                      {withoutLead(
                        row.task.title,
                        row.workOrder?.number ?? row.task.key,
                      )}
                    </span>
                    <span className="text-muted-foreground text-xs">
                      {[
                        row.workOrder
                          ? statuses[
                              row.workOrder.status as keyof typeof statuses
                            ]
                          : row.task.status,
                        allowed ? null : t("sales:orders.cancel.workNoRight"),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </Label>
                </li>
              );
            })}
          </ul>
        </fieldset>
      )}
    </FormDialog>
  );
}

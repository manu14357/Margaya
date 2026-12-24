import { compareDecimal } from "@margaya/apps";
import { Link } from "@tanstack/react-router";
import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Ellipsis,
  ExternalLink,
  History,
  Pencil,
  Plus,
  Trash2,
  Undo2,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { useItemMethodLabels } from "@/components/item-method/item-method-ui";
import {
  ConfirmDelete,
  MetaLine,
  RecordSection,
  SectionEmpty,
  SectionList,
  useFormatMinutes,
} from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "@/components/ui/menu";
import type {
  WorkOrder,
  WorkOrderOperation,
} from "@/fetchers/production/work-orders";
import { useWorkOrderMutations } from "@/hooks/mutations/production/use-work-order-mutations";
import { cn } from "@/lib/cn";
import { toast } from "@/lib/toast";
import { EarlierWorkDialog } from "./earlier-work-dialog";
import { SendOperationOutside, SendOutsideMenuItem } from "./operation-extras";
import { OperationDialog } from "./order-operation-dialog";
import { can, useOrderError } from "./order-ui";
import { leftToSendBack, SendBackDialog } from "./send-back-dialog";
import { OperationStatusBadge, QuantityProgress } from "./status";

type Open =
  | { kind: "form"; operation: WorkOrderOperation | null }
  | { kind: "back"; operation: WorkOrderOperation }
  | { kind: "earlier"; operation: WorkOrderOperation }
  | { kind: "outside"; operation: WorkOrderOperation }
  | { kind: "remove"; operation: WorkOrderOperation };

/** The ids with `id` one place up or down; null at the end of the list. */
export function movedIds(
  ids: readonly string[],
  id: string,
  by: -1 | 1,
): string[] | null {
  const from = ids.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= ids.length) return null;
  const next = [...ids];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** "Operations": how the pieces are made, and how far each step is. */
export function OrderOperationsSection({
  workspaceId,
  order,
}: {
  workspaceId: string;
  order: WorkOrder;
}) {
  const { t } = useTranslation();
  const explain = useOrderError();
  const { removeOperation, sortOperations } = useWorkOrderMutations({
    workspaceId,
    orderId: order.id,
  });
  const [open, setOpen] = useState<Open | null>(null);
  const editable = can(order, "update");
  const ids = order.operations.map((operation) => operation.id);
  const close = () => setOpen(null);
  const failed = (caught: unknown) => toast.error(explain(caught));

  return (
    <RecordSection
      id="order-operations-heading"
      title={t("production:orders.operations.title")}
      actions={
        editable && (
          <Button
            variant="ghost"
            size="xs"
            onClick={() => setOpen({ kind: "form", operation: null })}
          >
            <Plus aria-hidden />
            {t("production:orders.operations.add")}
          </Button>
        )
      }
    >
      {order.operations.length === 0 ? (
        <SectionEmpty>{t("production:orders.operations.empty")}</SectionEmpty>
      ) : (
        <SectionList>
          {order.operations.map((operation, index) => (
            <OperationRow
              key={operation.id}
              workspaceId={workspaceId}
              order={order}
              operation={operation}
              index={index}
              menu={
                <OperationMenu
                  workspaceId={workspaceId}
                  order={order}
                  operation={operation}
                  editable={editable}
                  first={index === 0}
                  last={index === ids.length - 1}
                  moving={sortOperations.isPending}
                  onEdit={() => setOpen({ kind: "form", operation })}
                  onMove={(by) => {
                    const next = movedIds(ids, operation.id, by);
                    if (next) sortOperations.mutate(next, { onError: failed });
                  }}
                  onSendBack={() => setOpen({ kind: "back", operation })}
                  onEarlierWork={() => setOpen({ kind: "earlier", operation })}
                  onSendOutside={() => setOpen({ kind: "outside", operation })}
                  onRemove={() => setOpen({ kind: "remove", operation })}
                />
              }
            />
          ))}
        </SectionList>
      )}
      <OperationDialog
        workspaceId={workspaceId}
        order={order}
        open={open?.kind === "form"}
        operation={open?.kind === "form" ? open.operation : null}
        onClose={close}
      />
      <SendBackDialog
        workspaceId={workspaceId}
        order={order}
        operation={open?.kind === "back" ? open.operation : null}
        onClose={close}
      />
      <EarlierWorkDialog
        workspaceId={workspaceId}
        order={order}
        operation={open?.kind === "earlier" ? open.operation : null}
        onClose={close}
      />
      {open?.kind === "outside" && (
        <SendOperationOutside
          workspaceId={workspaceId}
          operation={open.operation}
          unit={order.item.unit}
          open
          onClose={close}
        />
      )}
      <ConfirmDelete
        name={open?.kind === "remove" ? open.operation.name : ""}
        description={t("production:orders.operations.removeDescription")}
        open={open?.kind === "remove"}
        onOpenChange={(next) => !next && close()}
        pending={removeOperation.isPending}
        onConfirm={() => {
          if (open?.kind !== "remove") return;
          removeOperation.mutate(open.operation.id, {
            onSuccess: close,
            onError: (caught) => {
              close();
              failed(caught);
            },
          });
        }}
      />
    </RecordSection>
  );
}

function OperationRow({
  workspaceId,
  order,
  operation,
  index,
  menu,
}: {
  workspaceId: string;
  order: WorkOrder;
  operation: WorkOrderOperation;
  index: number;
  menu: ReactNode;
}) {
  const { t } = useTranslation();
  const [expanded, setExpanded] = useState(false);
  const place = operation.workCenter?.name ?? operation.workCenterText;
  const gone = operation.status === "cancelled";
  return (
    <li>
      <div className="flex items-center gap-1 pe-2">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
          className="flex min-h-12 min-w-0 flex-1 flex-col gap-1.5 px-3 py-2 text-start outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset sm:flex-row sm:items-center sm:gap-3"
        >
          <span className="flex min-w-0 flex-1 items-start gap-2">
            <ChevronRight
              aria-hidden
              className={cn(
                "mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform",
                expanded && "rotate-90",
              )}
            />
            <span className="min-w-0">
              <span
                className={cn(
                  "block break-words font-medium text-[13px] leading-[18px]",
                  gone && "text-muted-foreground line-through",
                )}
              >
                {index + 1}. {operation.name}
              </span>
              <MetaLine
                parts={[
                  place,
                  operation.assignee?.name,
                  operation.reworkOfId && (
                    <Badge key="rework" variant="warning" size="sm">
                      {t("production:orders.operations.rework")}
                    </Badge>
                  ),
                ]}
              />
            </span>
          </span>
          <span className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 ps-6 sm:ps-0">
            {!gone && (
              <QuantityProgress
                className="w-36"
                good={operation.goodQuantity}
                scrapped={operation.scrappedQuantity}
                target={operation.targetQuantity}
                unit={order.item.unit}
              />
            )}
            <OperationStatusBadge
              status={operation.status}
              className="sm:min-w-24 sm:justify-start"
            />
          </span>
        </button>
        {menu}
      </div>
      {expanded && (
        <OperationFacts
          workspaceId={workspaceId}
          order={order}
          operation={operation}
        />
      )}
    </li>
  );
}

// Work can go out before the order is released, and no more once it is done.
const OUTSIDE_STATUSES = ["draft", "released", "in_progress", "paused"];
const OPEN_STATUSES = ["released", "in_progress", "paused", "completed"];

function OperationMenu({
  workspaceId,
  order,
  operation,
  editable,
  first,
  last,
  moving,
  onEdit,
  onMove,
  onSendBack,
  onEarlierWork,
  onSendOutside,
  onRemove,
}: {
  workspaceId: string;
  order: WorkOrder;
  operation: WorkOrderOperation;
  editable: boolean;
  first: boolean;
  last: boolean;
  moving: boolean;
  onEdit: () => void;
  onMove: (by: -1 | 1) => void;
  onSendBack: () => void;
  onEarlierWork: () => void;
  onSendOutside: () => void;
  onRemove: () => void;
}) {
  const { t } = useTranslation();
  const unfinished =
    operation.status !== "done" && operation.status !== "cancelled";
  const earlier = can(order, "enter_earlier_work") && unfinished;
  const sendBack =
    can(order, "send_back") &&
    unfinished &&
    compareDecimal(leftToSendBack(order.operations, operation).left, "0") > 0;
  const removable = editable && operation.untouched;
  if (!editable && !sendBack && !earlier) return null;
  const label = t("production:orders.operations.actionsFor", {
    name: operation.name,
  });
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            title={label}
          />
        }
      >
        <Ellipsis aria-hidden />
      </MenuTrigger>
      <MenuPopup align="end" className="min-w-44">
        {editable && (
          <>
            <MenuItem onClick={onEdit}>
              <Pencil aria-hidden />
              {t("production:orders.operations.edit")}
            </MenuItem>
            <MenuItem disabled={first || moving} onClick={() => onMove(-1)}>
              <ArrowUp aria-hidden />
              {t("production:orders.operations.up")}
            </MenuItem>
            <MenuItem disabled={last || moving} onClick={() => onMove(1)}>
              <ArrowDown aria-hidden />
              {t("production:orders.operations.down")}
            </MenuItem>
          </>
        )}
        {sendBack && (
          <MenuItem onClick={onSendBack}>
            <Undo2 aria-hidden />
            {t("production:orders.sendBack.action")}
          </MenuItem>
        )}
        {earlier && (
          <MenuItem onClick={onEarlierWork}>
            <History aria-hidden />
            {t("production:orders.earlier.action")}
          </MenuItem>
        )}
        {OUTSIDE_STATUSES.includes(order.status) && unfinished && (
          <SendOutsideMenuItem
            workspaceId={workspaceId}
            operation={operation}
            onSend={onSendOutside}
          />
        )}
        {removable && (
          <>
            <MenuSeparator />
            <MenuItem variant="destructive" onClick={onRemove}>
              <Trash2 aria-hidden />
              {t("production:orders.operations.remove")}
            </MenuItem>
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}

function OperationFacts({
  workspaceId,
  order,
  operation,
}: {
  workspaceId: string;
  order: WorkOrder;
  operation: WorkOrderOperation;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const minutes = useFormatMinutes();
  const { stepKind } = useItemMethodLabels();
  const names = new Map(
    order.operations.map((one, index) => [one.id, `${index + 1}. ${one.name}`]),
  );
  const planned =
    Number(operation.setupMinutes) +
    Number(operation.runMinutes) * Number(operation.targetQuantity);
  const facts: [string, string | null][] = [
    [
      t("production:orders.operations.planned"),
      planned > 0 ? minutes(Math.max(1, planned)) : null,
    ],
    [
      t("production:orders.operations.after"),
      operation.dependsOn.map((id) => names.get(id) ?? "").join(", ") || null,
    ],
    [
      t("production:orders.operation.workInstruction"),
      operation.workInstruction
        ? t("production:orders.operations.instructionVersion", {
            name: `${operation.workInstruction.number} ${operation.workInstruction.name}`,
            version: operation.workInstruction.version,
          })
        : null,
    ],
    [
      t("production:orders.operation.checklist"),
      operation.checklist?.name ?? null,
    ],
    [
      t("production:orders.operations.tools"),
      operation.tools
        .map((tool) => `${tool.number} ${tool.name} (${format(tool.quantity)})`)
        .join(", ") || null,
    ],
    [
      t("production:orders.operations.parameters"),
      operation.parameters
        .map(({ key, value, unit }) =>
          [`${key}:`, value, unit].filter(Boolean).join(" "),
        )
        .join(", ") || null,
    ],
    [t("production:orders.operations.shortReason"), operation.shortReason],
  ];
  const shown = facts.filter(([, value]) => value);
  return (
    <div className="space-y-3 border-border/60 border-t bg-muted/30 px-4 py-3 text-sm sm:ps-9">
      {operation.instruction && (
        <p className="whitespace-pre-line break-words">
          {operation.instruction}
        </p>
      )}
      {shown.length > 0 && (
        <dl className="grid gap-x-6 gap-y-1.5 sm:grid-cols-2">
          {shown.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="break-words">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {operation.steps.length > 0 && (
        <div>
          <p className="text-muted-foreground text-xs">
            {t("production:orders.operations.steps")}
          </p>
          <ul className="list-disc ps-5">
            {operation.steps.map((step) => (
              <li key={step.id} className="break-words">
                {step.label}{" "}
                <span className="text-muted-foreground text-xs">
                  {[
                    stepKind[step.kind],
                    stepRange(step, format),
                    step.required && t("production:orders.operations.required"),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {OPEN_STATUSES.includes(order.status) && (
        <Button
          variant="outline"
          size="sm"
          render={
            <Link
              to="/dashboard/workspace/$workspaceId/production/floor/operations/$operationId"
              params={{ workspaceId, operationId: operation.id }}
            />
          }
        >
          <ExternalLink aria-hidden />
          {t("production:orders.operations.openFloor")}
        </Button>
      )}
    </div>
  );
}

function stepRange(
  step: WorkOrderOperation["steps"][number],
  format: (value: string, unit?: string | null) => string,
): string | null {
  if (step.min === null && step.max === null) return null;
  const range = [step.min, step.max]
    .map((value) => (value === null ? "…" : format(value)))
    .join(" – ");
  return step.unit ? `${range} ${step.unit}` : range;
}

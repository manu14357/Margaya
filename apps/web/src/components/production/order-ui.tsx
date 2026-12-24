import { Link } from "@tanstack/react-router";
import { CalendarClock, Flag } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useDeferredValue, useState } from "react";
import { useTranslation } from "react-i18next";
import { inventoryErrorText } from "@/components/inventory/count-errors";
import {
  type FieldProps,
  SearchSelect,
  stateOf,
} from "@/components/inventory/pickers";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { MetaLine } from "@/components/maintenance/maintenance-common";
import { ProjectedFinish } from "@/components/scheduling/schedule-ui";
import type { ItemPickerItem } from "@/fetchers/item-method/item-method";
import type {
  WorkOrder,
  WorkOrderPriority,
  WorkOrderStatus,
  WorkOrderSummary,
} from "@/fetchers/production/work-orders";
import { useItemPicker } from "@/hooks/queries/item-method/use-item-methods";
import { cn } from "@/lib/cn";
import { formatDateMedium } from "@/lib/format";
import {
  type PostingProblem,
  readStatusConflict,
} from "@/lib/posting/preflight";
import { formatCalendarDate } from "@/lib/recurrence";
import { useDescribeFloorProblem } from "./floor-ui";
import {
  QuantityProgress,
  useWorkOrderStatusLabels,
  WorkOrderStatusBadge,
} from "./status";

// Shared by the work order screens: words, dates, problems and the item field.

export const WORK_ORDER_RECORD = "work_order";
export const WORK_ORDER_STATUSES: readonly WorkOrderStatus[] = [
  "draft",
  "released",
  "in_progress",
  "paused",
  "completed",
  "closed",
  "cancelled",
];
export const PRIORITIES: readonly WorkOrderPriority[] = [
  "low",
  "normal",
  "high",
  "urgent",
];

export function usePriorityLabels(): Record<WorkOrderPriority, string> {
  const { t } = useTranslation();
  return {
    low: t("production:orders.priority.low"),
    normal: t("production:orders.priority.normal"),
    high: t("production:orders.priority.high"),
    urgent: t("production:orders.priority.urgent"),
  };
}

/** A flag for high and urgent; nothing for the rest. */
export function PriorityMark({ priority }: { priority: WorkOrderPriority }) {
  const labels = usePriorityLabels();
  if (priority !== "high" && priority !== "urgent") return null;
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1",
        priority === "urgent" && "text-destructive-foreground",
      )}
    >
      <Flag aria-hidden className="size-3.5" />
      {labels[priority]}
    </span>
  );
}

export function useDay() {
  const { i18n } = useTranslation();
  return (value: string) => formatCalendarDate(value, i18n.language);
}

/** "Due Dec 20", red with an icon once it is late. */
export function OrderDue({
  dueDate,
  late,
}: {
  dueDate: string | null;
  late: boolean;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (!dueDate) return null;
  if (!late) {
    return <span>{t("production:orders.due", { date: day(dueDate) })}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 text-destructive-foreground">
      <CalendarClock aria-hidden className="size-3.5" />
      {t("production:orders.late", { date: day(dueDate) })}
    </span>
  );
}

/** What the plan thinks; the order's own dates stay as they are. */
export const orderFinish = (
  order: Pick<WorkOrderSummary, "projected" | "status">,
) =>
  order.projected?.finish &&
  !["completed", "closed", "cancelled"].includes(order.status)
    ? { finish: order.projected.finish, late: order.projected.late }
    : null;

/** "Finish Dec 24", from the plan; nothing for an order it has no place for. */
export function OrderFinish({
  order,
}: {
  order: Pick<WorkOrderSummary, "projected" | "status">;
}) {
  const { i18n } = useTranslation();
  const planned = orderFinish(order);
  if (!planned) return null;
  return (
    <ProjectedFinish
      date={formatDateMedium(planned.finish, i18n.language)}
      late={planned.late}
    />
  );
}

export const itemLabel = (item: { number: string; revision: string }) =>
  item.revision ? `${item.number} ${item.revision}` : item.number;

export function orderLink(
  workspaceId: string,
  orderId: string,
  children?: ReactNode,
) {
  return (
    <Link
      to="/dashboard/workspace/$workspaceId/production/orders/$orderId"
      params={{ workspaceId, orderId }}
      // A key with undefined would hide what a Button puts inside.
      {...(children === undefined ? {} : { children })}
    />
  );
}

export function can(
  order: Pick<WorkOrder, "allowedActions">,
  action: string,
): boolean {
  return order.allowedActions.includes(action);
}

/** Text as the API stores it: trimmed, or null when empty. */
export const orNull = (value: string) => value.trim() || null;

/** "100.500000" reads "100.5" in a field. */
export const plain = (value: string) =>
  value.includes(".") ? value.replace(/\.?0+$/, "") : value;

const STARTED = new Set<WorkOrderStatus>([
  "in_progress",
  "paused",
  "completed",
  "closed",
]);

/** What a row says about an order: due date, progress and status. */
export function OrderMeta({
  order,
  wide = true,
  show = () => true,
}: {
  order: WorkOrderSummary;
  /** False where there is no room for the operation and the customer. */
  wide?: boolean;
  /** The list's column chooser: due, finish, operation, customer, quantity, status. */
  show?: (column: string) => boolean;
}) {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  const open = !["completed", "closed", "cancelled"].includes(order.status);
  const planned = orderFinish(order);
  return (
    <>
      <MetaLine
        // The last ones are for wide screens; each takes its dot with it.
        className="max-sm:order-1 max-xl:[&>span:has([data-wide])]:hidden"
        parts={[
          open &&
            (order.priority === "high" || order.priority === "urgent") && (
              <PriorityMark key="priority" priority={order.priority} />
            ),
          open && order.dueDate && show("due") && (
            <OrderDue key="due" dueDate={order.dueDate} late={order.late} />
          ),
          planned && (wide || planned.late) && show("finish") && (
            // Late is worth the room everywhere.
            <span
              key="finish"
              data-wide={planned.late ? undefined : true}
              className="whitespace-nowrap"
            >
              <OrderFinish order={order} />
            </span>
          ),
          wide && open && order.currentOperation && show("operation") && (
            <span
              key="now"
              data-wide
              className="truncate"
              title={t("production:orders.fields.now")}
            >
              {order.currentOperation}
            </span>
          ),
          wide && order.customerName && show("customer") && (
            <span key="customer" data-wide className="truncate">
              {order.customerName}
            </span>
          ),
        ]}
      />
      {!show("quantity") ? null : STARTED.has(order.status) ? (
        <QuantityProgress
          className="max-sm:order-2 max-sm:w-full sm:w-36 sm:shrink-0"
          good={order.completedQuantity}
          scrapped={order.scrappedQuantity}
          target={order.quantity}
          unit={order.item.unit}
        />
      ) : (
        <span className="text-xs tabular-nums max-sm:order-1 sm:w-36 sm:shrink-0">
          {format(order.quantity, order.item.unit)}
        </span>
      )}
      {show("status") && (
        <WorkOrderStatusBadge
          status={order.status}
          className="sm:min-w-24 sm:justify-start"
        />
      )}
    </>
  );
}

/** The app's sentence for a problem code; material's and stock's for the rest. */
export function useOrderProblem() {
  const { t } = useTranslation();
  const format = useFormatQuantity();
  // What the floor asks before finishing keeps an order open too.
  const describeFloor = useDescribeFloorProblem();
  return useCallback(
    (problem: PostingProblem): string => {
      const values = problem.values ?? {};
      const text = (key: string) => String(values[key] ?? "");
      const quantity = (key: string) => format(text(key) || "0");
      const operation = text("operation");
      switch (problem.code) {
        case "instruction_not_published":
          return t("production:orders.problems.instructionNotPublished", {
            operation,
            instruction: text("instruction") || text("number"),
          });
        case "instruction_missing":
        case "instruction_not_chosen":
          return t("production:orders.problems.instructionNotChosen", {
            operation,
          });
        case "item_not_in_use":
          return t("production:orders.problems.itemNotInUse", {
            item: text("item"),
          });
        case "item_not_released":
          return t("production:orders.problems.itemNotReleased", {
            item: text("item"),
          });
        case "work_center_inactive":
          return t("production:orders.problems.workCenterInactive", {
            operation,
            workCenter: text("workCenter"),
          });
        case "nothing_completed":
          return t("production:orders.problems.nothingCompleted");
        case "operations_running":
          return t("production:orders.problems.operationsRunning");
        case "complete_short":
          return t("production:orders.problems.completeShort", {
            completed: quantity("completed"),
            quantity: quantity("quantity"),
          });
        case "output_not_received":
          return t("production:orders.problems.outputNotReceived", {
            quantity: quantity("quantity"),
          });
        case "material_not_issued":
          return t("production:orders.problems.materialNotIssued", {
            count: Number(values.count) || 1,
          });
        case "final_inspection_open":
          return t("production:orders.problems.finalInspectionOpen", {
            lot: text("lot"),
          });
        case "material_still_out":
          return t("production:orders.problems.materialStillOut");
        case "output_already_received":
          return t("production:orders.problems.outputAlreadyReceived", {
            quantity: quantity("quantity"),
          });
        case "child_orders_open":
          return t("production:orders.problems.childOrdersOpen");
        case "over_completion":
          return t("production:orders.problems.overCompletion", {
            good: quantity("good"),
            target: quantity("target"),
          });
        case "instruction_not_started":
        case "instruction_not_finished":
          return t("production:orders.problems.instructionNotFinished", {
            name: text("name"),
          });
        case "cost_written_off":
          return t("production:orders.problems.costWrittenOff");
        case "record_missing":
          return t("production:orders.problems.recordMissing");
        case "record_not_confirmed":
          return t("production:orders.problems.recordNotConfirmed");
        case "record_out_of_date":
          return t("production:orders.problems.recordOutOfDate");
        default:
          return describeFloor(problem);
      }
    },
    [describeFloor, format, t],
  );
}

/** A failed call in words: a status someone else changed, or what it said. */
export function useOrderError() {
  const { t } = useTranslation();
  const statuses = useWorkOrderStatusLabels();
  return useCallback(
    (caught: unknown): string => {
      const conflict = readStatusConflict(caught);
      if (conflict) {
        return t("production:orders.moved", {
          status:
            statuses[conflict.status as WorkOrderStatus] ?? conflict.status,
        });
      }
      return inventoryErrorText(caught, t("production:orders.failed"));
    },
    [statuses, t],
  );
}

const MADE_KINDS = ["part", "material", "consumable", "tool"];

/** The item an order makes, or a tool; found as you type. */
export function OrderItemPicker({
  workspaceId,
  value,
  onChange,
  kinds = MADE_KINDS,
  ...field
}: FieldProps & {
  workspaceId: string;
  value: ItemPickerItem | null;
  onChange: (item: ItemPickerItem | null) => void;
  kinds?: readonly string[];
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const q = useDeferredValue(search.trim());
  const list = useItemPicker(workspaceId, q ? { q } : {}, open);
  // What is made here first; the rest can still be made once.
  const options = (list.data?.items ?? [])
    .filter((item) => kinds.includes(item.kind))
    .sort((a, b) => Number(b.supply === "make") - Number(a.supply === "make"));
  return (
    <SearchSelect<ItemPickerItem>
      {...field}
      value={value?.id ?? null}
      chosen={value}
      options={options}
      state={stateOf(list)}
      onOpenChange={setOpen}
      search={search}
      onSearchChange={setSearch}
      onSelect={onChange}
      text={(item) => `${itemLabel(item)} · ${item.name}`}
      placeholder={t("production:orders.itemPicker.placeholder")}
      searchLabel={t("production:orders.itemPicker.search")}
      emptyText={t("production:orders.itemPicker.none")}
      row={(item) => (
        <span className="flex min-w-0 items-center gap-2">
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate">{item.name}</span>
            <span className="truncate font-mono text-[11px] text-muted-foreground">
              {itemLabel(item)}
            </span>
          </span>
          <span className="shrink-0 text-muted-foreground text-xs">
            {item.unit.code}
          </span>
        </span>
      )}
    />
  );
}

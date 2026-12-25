import { useTranslation } from "react-i18next";
import { useSkillPassHistory } from "@/components/people/people-history";
import type { WorkOrderStatus } from "@/fetchers/production/work-orders";
import { formatDateTime } from "@/lib/format";
import { useCostHistory } from "./cost-history";
import { usePriorityLabels } from "./order-ui";
import { useWorkOrderStatusLabels } from "./status";

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** How the shared history tells what happened to a work order. */
export function useWorkOrderHistory() {
  const { t, i18n } = useTranslation();
  const when = (value: unknown) => formatDateTime(text(value), i18n.language);
  const statuses = useWorkOrderStatusLabels();
  const priorities = usePriorityLabels();
  const describeCost = useCostHistory();
  const describePass = useSkillPassHistory();

  const fields: Record<string, string> = {
    quantity: t("production:orders.fields.quantity"),
    scrapAllowance: t("production:orders.fields.allowance"),
    startDate: t("production:orders.fields.startDate"),
    dueDate: t("production:orders.fields.dueDate"),
    siteId: t("production:orders.fields.site"),
    outputBinId: t("production:orders.fields.bin"),
    priority: t("production:orders.fields.priority"),
    reference: t("production:orders.fields.reference"),
    customerName: t("production:orders.fields.customer"),
    notes: t("production:orders.fields.notes"),
    status: t("production:orders.fields.status"),
  };

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const cost = describeCost(action, changes) ?? describePass(action, changes);
    if (cost) return cost;
    const operation = text(changes.operation);
    const document = text(changes.document);
    const item = text(changes.item);
    switch (action) {
      case "method_copied":
        return t("production:orders.history.methodCopied", {
          version: text(changes.version),
        });
      case "method_saved_to_item":
        return t("production:orders.history.methodSaved", {
          version: text(changes.version),
        });
      case "operation_added":
        return t("production:orders.history.operationAdded", { operation });
      case "operation_changed":
        return t("production:orders.history.operationChanged", { operation });
      case "operation_removed":
        return t("production:orders.history.operationRemoved", { operation });
      case "operations_sorted":
        return t("production:orders.history.operationsSorted");
      case "instruction_finished": {
        const instruction = text(changes.instruction);
        const reason = text(changes.reason);
        return reason
          ? t("production:instructions.history.finishedEarlyOnOrder", {
              instruction,
              operation,
              reason,
            })
          : t("production:instructions.history.finishedOnOrder", {
              instruction,
              operation,
            });
      }
      case "operation_finished":
        return t("production:orders.history.operationFinished", { operation });
      case "operation_moved": {
        const workCenter = text(changes.workCenter);
        return workCenter
          ? t("production:orders.history.operationMovedTo", {
              operation,
              workCenter,
            })
          : t("production:orders.history.operationMoved", { operation });
      }
      case "operation_reopened":
        return t("production:orders.history.operationReopened", { operation });
      case "earlier_work_entered": {
        const what = {
          operation,
          from: when(changes.start),
          to: when(changes.end),
        };
        const person = text(changes.person);
        return person
          ? t("production:orders.history.earlierWork", { ...what, person })
          : t("production:orders.history.earlierMachineWork", what);
      }
      case "time_changed":
      case "time_deleted": {
        const what = {
          operation,
          person: text(changes.person) || t("common:people.unknown"),
          from: when(changes.from),
        };
        if (action === "time_deleted") {
          return t("production:orders.history.timeDeleted", what);
        }
        const newFrom = when(changes.newFrom);
        return changes.newTo
          ? t("production:orders.history.timeChanged", {
              ...what,
              newFrom,
              newTo: when(changes.newTo),
            })
          : t("production:orders.history.timerChanged", { ...what, newFrom });
      }
      case "sent_back":
        return t("production:orders.history.sentBack", {
          operation,
          quantity: text(changes.quantity),
          count: Number(changes.quantity) || 0,
        });
      case "rework_routing_applied":
        return t("production:orders.history.reworkRouting", {
          operation,
          routing: text(changes.routing),
          quantity: text(changes.quantity),
        });
      case "instruction_updated":
        return t("production:orders.history.instructionUpdated", {
          operation,
          instruction: text(changes.instruction),
          version: text(changes.to),
        });
      case "outside_ordered":
        return t("production:orders.history.outsideOrdered", {
          operation,
          supplier: text(changes.supplier),
          number: text(changes.purchaseOrder),
        });
      case "outside_cancelled":
        return t("production:orders.history.outsideCancelled", { operation });
      case "parts_scrapped":
        return t("production:orders.history.partsScrapped", {
          operation,
          item,
          quantity: text(changes.quantity),
        });
      case "parts_scrap_reversed":
        return t("production:orders.history.partsScrapReversed", {
          quantity: text(changes.quantity),
        });
      case "material_issued":
        return t("production:orders.history.materialIssued", { document });
      case "material_returned":
        return t("production:orders.history.materialReturned", { document });
      case "material_backflushed":
        return t("production:orders.history.materialBackflushed", { document });
      case "material_move_taken_back":
      case "output_taken_back":
        return t("production:orders.history.takenBack", { document });
      case "output_received":
        return t("production:orders.history.outputReceived", { document });
      case "material_added":
        return t("production:orders.history.materialAdded", { item });
      case "material_updated":
        return t("production:orders.history.materialUpdated", { item });
      case "material_removed":
        return t("production:orders.history.materialRemoved", { item });
      case "picking_list_created":
        return t("production:orders.history.pickingList", { document });
      default:
        return null;
    }
  };

  return {
    describeAction,
    describeField: (field: string) => fields[field] ?? null,
    describeValue: (field: string, value: string) =>
      field === "status"
        ? (statuses[value as WorkOrderStatus] ?? null)
        : field === "priority"
          ? (priorities[value as keyof typeof priorities] ?? null)
          : null,
  };
}

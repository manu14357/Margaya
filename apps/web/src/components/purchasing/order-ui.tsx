import { CalendarClock } from "lucide-react";
import { useTranslation } from "react-i18next";
import { budgetProblemText } from "@/components/costing/budget-problem-text";
import { useDescribeStockProblem } from "@/components/inventory/document-labels";
import { formatQuantity } from "@/components/inventory/quantity";
import { errorText } from "@/components/maintenance/maintenance-common";
import { Badge } from "@/components/ui/badge";
import type {
  Order,
  OrderLine,
  OrderStatus,
  OrderSummary,
} from "@/fetchers/purchasing/orders";
import { cn } from "@/lib/cn";
import {
  type PostingProblem,
  readPreflight,
  readStatusConflict,
} from "@/lib/posting/preflight";
import { useDay } from "./quote-ui";

// Shared by the order screens: statuses, lines in words, problems, errors.

export const ORDER_RECORD = "purchase_order";
export const ORDER_STATUSES: readonly OrderStatus[] = [
  "draft",
  "in_approval",
  "released",
  "partially_received",
  "received",
  "closed",
  "cancelled",
];

const STATUS_DOT: Record<OrderStatus, string> = {
  draft: "bg-(--status-backlog)",
  in_approval: "bg-(--status-unstarted)",
  released: "bg-(--status-started)",
  partially_received: "bg-(--status-started)",
  received: "bg-(--status-completed)",
  closed: "bg-(--status-completed)",
  cancelled: "bg-(--status-cancelled)",
};

export function useOrderStatusLabels(): Record<OrderStatus, string> {
  const { t } = useTranslation();
  return {
    draft: t("purchasing:orders.status.draft"),
    in_approval: t("purchasing:orders.status.in_approval"),
    released: t("purchasing:orders.status.released"),
    partially_received: t("purchasing:orders.status.partially_received"),
    received: t("purchasing:orders.status.received"),
    closed: t("purchasing:orders.status.closed"),
    cancelled: t("purchasing:orders.status.cancelled"),
  };
}

/** The status, and that a released order is being changed. */
export function OrderStatusBadge({
  order,
  className,
}: {
  order: Pick<OrderSummary, "status" | "amending">;
  className?: string;
}) {
  const { t } = useTranslation();
  const labels = useOrderStatusLabels();
  return (
    <>
      <Badge variant="outline" className={cn("gap-1.5 font-medium", className)}>
        <span
          aria-hidden
          className={cn("size-1.5 rounded-full", STATUS_DOT[order.status])}
        />
        {labels[order.status]}
      </Badge>
      {order.amending && (
        <Badge variant="warning">{t("purchasing:orders.changing")}</Badge>
      )}
    </>
  );
}

/** "Due Dec 20", red with an icon once it is late. */
export function DueDay({
  dueDate,
  late,
}: {
  dueDate: string | null;
  late: boolean;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (!dueDate) return null;
  if (!late)
    return <span>{t("purchasing:orders.due", { date: day(dueDate) })}</span>;
  return (
    <span className="inline-flex items-center gap-1 text-destructive-foreground">
      <CalendarClock aria-hidden className="size-3.5" />
      {t("purchasing:orders.late", { date: day(dueDate) })}
    </span>
  );
}

/** What a line is called: the item's number and name, or its own text. */
export function lineTitle(line: Pick<OrderLine, "item" | "description">) {
  return line.description || line.item?.name || "";
}

export function useLineQuantity() {
  const { i18n } = useTranslation();
  return (value: string, unitCode: string | null) =>
    formatQuantity(value, i18n.language, unitCode);
}

export function can(order: Pick<Order, "allowedActions">, action: string) {
  return order.allowedActions.includes(action);
}

const text = (value: unknown) =>
  value === undefined || value === null ? "" : String(value);

/** The app's sentence for a problem code; the API's text for the rest. */
export function useOrderProblem() {
  const { t } = useTranslation();
  const quantity = useLineQuantity();
  // Receiving books stock, so it can answer with any stock problem.
  const describeStock = useDescribeStockProblem();
  return (problem: PostingProblem): string => {
    const values = problem.values ?? {};
    const supplier = text(values.supplier);
    const item = text(values.item);
    const unit = text(values.unit) || null;
    switch (problem.code) {
      case "no_lines":
        return t("purchasing:orders.problems.noLines");
      case "promised_date_missing":
        return t("purchasing:orders.problems.promisedDateMissing");
      case "price_missing":
        return t("purchasing:orders.problems.priceMissing", { item });
      case "item_obsolete":
        return t("purchasing:orders.problems.itemObsolete", { item });
      case "item_draft":
        return t("purchasing:orders.problems.itemDraft", { item });
      case "below_minimum":
        return t("purchasing:orders.problems.belowMinimum", {
          item,
          minimum: quantity(text(values.minimum), null),
        });
      case "not_a_multiple":
        return t("purchasing:orders.problems.notAMultiple", {
          item,
          multiple: quantity(text(values.multiple), null),
        });
      case "approval_project_missing":
        return t("purchasing:orders.problems.approvalProject");
      case "supplier_inactive":
        return t("purchasing:orders.problems.supplierInactive", { supplier });
      case "supplier_rejected":
        return t("purchasing:orders.problems.supplierRejected", { supplier });
      case "supplier_not_approved":
        return t("purchasing:orders.problems.supplierNotApproved", {
          supplier,
        });
      case "supplier_approval_pending":
        return t("purchasing:orders.problems.supplierPending", { supplier });
      case "supplier_contact_missing":
        return t("purchasing:orders.problems.supplierContact", { supplier });
      case "over_receipt":
        return problem.severity === "warn"
          ? t("purchasing:orders.problems.overReceiptWarn", {
              item: text(values.line),
              total: quantity(text(values.total), unit),
              ordered: quantity(text(values.ordered), unit),
              tolerance: quantity(text(values.tolerance), null),
            })
          : t("purchasing:orders.problems.overReceipt", {
              item: text(values.line),
              total: quantity(text(values.total), unit),
              allowed: quantity(text(values.allowed), unit),
            });
      case "line_closed_short":
        return t("purchasing:orders.problems.lineClosedShort", {
          item: text(values.line),
        });
      case "lines_outstanding":
        return t("purchasing:orders.problems.linesOutstanding", {
          count: Number(values.count ?? 0),
        });
      case "recently_sent":
        return t("purchasing:orders.problems.recentlySent", {
          to: text(values.to),
        });
      case "email_off":
        return t("purchasing:orders.problems.emailOff");
      case "budget_total_exceeded":
      case "budget_material_exceeded":
      case "budget_not_checked":
        return budgetProblemText(t, problem);
      default:
        return describeStock(problem);
    }
  };
}

/** A failed write in words; answers the API gives as JSON get our text. */
export function useOrderError() {
  const { t } = useTranslation();
  const describe = useOrderProblem();
  return (caught: unknown): string => {
    const preflight = readPreflight(caught);
    if (preflight) return preflight.problems.map(describe).join(" ");
    if (readStatusConflict(caught)) return t("purchasing:orders.toast.movedOn");
    return errorText(caught, t("purchasing:orders.toast.failed"));
  };
}

/** The history's sentence for a warning someone accepted. */
export function useOrderWarning() {
  const { t } = useTranslation();
  return (code: string): string | null => {
    switch (code) {
      case "price_missing":
        return t("purchasing:orders.warnings.priceMissing");
      case "item_obsolete":
        return t("purchasing:orders.warnings.itemObsolete");
      case "item_draft":
        return t("purchasing:orders.warnings.itemDraft");
      case "below_minimum":
        return t("purchasing:orders.warnings.belowMinimum");
      case "not_a_multiple":
        return t("purchasing:orders.warnings.notAMultiple");
      case "supplier_approval_pending":
        return t("purchasing:orders.warnings.supplierPending");
      case "over_receipt":
        return t("purchasing:orders.warnings.overReceipt");
      case "lines_outstanding":
        return t("purchasing:orders.warnings.linesOutstanding");
      case "recently_sent":
        return t("purchasing:orders.warnings.recentlySent");
      case "budget_total_exceeded":
      case "budget_material_exceeded":
        return t("costing:budgetProblems.accepted");
      case "budget_not_checked":
        return t("costing:budgetProblems.acceptedNotChecked");
      default:
        return null;
    }
  };
}

/** Names for the fields an edit changed, as the history lists them. */
export function useOrderFieldNames() {
  const { t } = useTranslation();
  const names: Record<string, string> = {
    supplierId: t("purchasing:orders.fields.supplier"),
    contactId: t("purchasing:orders.fields.contact"),
    locationId: t("purchasing:orders.fields.location"),
    currency: t("purchasing:orders.fields.currency"),
    orderDate: t("purchasing:orders.fields.orderDate"),
    requiredDate: t("purchasing:orders.fields.requiredDate"),
    promisedDate: t("purchasing:orders.fields.promisedDate"),
    supplierReference: t("purchasing:orders.fields.supplierReference"),
    shipToSiteId: t("purchasing:orders.fields.shipTo"),
    shipToText: t("purchasing:orders.fields.shipToText"),
    paymentTerms: t("purchasing:orders.fields.paymentTerms"),
    shippingMethod: t("purchasing:shipping.method"),
    incoterm: t("purchasing:shipping.incoterm"),
    carrier: t("purchasing:shipping.carrier"),
    internalNotes: t("purchasing:orders.fields.internalNotes"),
    supplierNotes: t("purchasing:orders.fields.supplierNotes"),
    projectId: t("purchasing:orders.fields.project"),
    buyerId: t("purchasing:orders.fields.buyer"),
    shippingCost: t("purchasing:orders.totals.shipping"),
    taxAmount: t("purchasing:orders.totals.tax"),
    changeReason: t("purchasing:orders.fields.changeReason"),
    supplier: t("purchasing:orders.fields.supplier"),
    lines: t("purchasing:orders.lines.title"),
    fields: t("purchasing:orders.fields.changed"),
  };
  return (field: string): string | null => names[field] ?? null;
}

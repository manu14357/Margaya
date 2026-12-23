import { Link } from "@tanstack/react-router";
import { CalendarClock } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useCustomerProblem } from "@/components/customers/customer-ui";
import { useDescribeStockProblem } from "@/components/inventory/document-labels";
import { useFormatQuantity } from "@/components/inventory/quantity";
import { errorText } from "@/components/maintenance/maintenance-common";
import { useOrderProblem } from "@/components/production/order-ui";
import { useDay } from "@/components/purchasing/quote-ui";
import type {
  SalesOrder,
  SalesOrderLine,
  SalesOrderStatus,
} from "@/fetchers/sales/orders";
import {
  type PostingProblem,
  readPreflight,
  readStatusConflict,
} from "@/lib/posting/preflight";
import { useSalesOrderStatusLabels } from "./status";

// Shared by the sales order screens: links, days, problems and the history.

export const ORDER_STATUSES: readonly SalesOrderStatus[] = [
  "draft",
  "in_approval",
  "open",
  "partly_shipped",
  "shipped",
  "closed",
  "cancelled",
];

type LinkElement = ReactElement<{ className?: string; children?: ReactNode }>;

export const salesOrderLink = (
  workspaceId: string,
  orderId: string,
  children?: ReactNode,
): LinkElement => (
  <Link
    to="/dashboard/workspace/$workspaceId/sales/orders/$orderId"
    params={{ workspaceId, orderId }}
  >
    {children}
  </Link>
);

export function can(order: Pick<SalesOrder, "allowedActions">, action: string) {
  return order.allowedActions.includes(action);
}

export function lineName(line: Pick<SalesOrderLine, "item" | "description">) {
  return line.description || line.item?.name || "";
}

/** "Promised Dec 20", red with an icon once it is late. */
export function PromisedDay({
  date,
  late,
}: {
  date: string | null;
  late: boolean;
}) {
  const { t } = useTranslation();
  const day = useDay();
  if (!date) return null;
  if (!late) {
    return <span>{t("sales:orders.promisedFor", { date: day(date) })}</span>;
  }
  return (
    <span className="inline-flex items-center gap-1 text-destructive-foreground">
      <CalendarClock aria-hidden className="size-3.5" />
      {t("sales:orders.lateSince", { date: day(date) })}
    </span>
  );
}

const text = (value: unknown) =>
  typeof value === "string" || typeof value === "number" ? String(value) : "";

/** The app's sentence for a problem code; the API's text for the rest. */
export function useSalesOrderProblem() {
  const { t } = useTranslation();
  const quantity = useFormatQuantity();
  const ofCustomer = useCustomerProblem();
  // Shipping books stock, so it can answer with any stock problem.
  const ofStock = useDescribeStockProblem();
  const ofWorkOrder = useOrderProblem();
  return (problem: PostingProblem): string => {
    const value = (key: string) => text(problem.values?.[key]);
    const amount = (key: string) =>
      quantity(value(key) || "0", value("unit") || null);
    const item = value("item");
    const count = Number(problem.values?.count ?? 0);
    switch (problem.code) {
      case "no_lines":
        return t("sales:orders.problems.noLines");
      case "customer_po_missing":
        return t("sales:orders.problems.customerPoMissing");
      case "customer_po_used":
        return t("sales:orders.problems.customerPoUsed", {
          order: value("order"),
          customerPo: value("customerPo"),
        });
      case "promised_date_missing":
        return t("sales:orders.problems.promisedDateMissing", { item });
      case "price_missing":
        return t("sales:orders.problems.priceMissing", { item });
      case "item_obsolete":
        return t("sales:orders.problems.itemObsolete", { item });
      case "item_draft":
        return t("sales:orders.problems.itemDraft", { item });
      case "short_stock":
        return t("sales:orders.problems.shortStock", {
          item,
          wanted: amount("wanted"),
          available: amount("available"),
        });
      case "approval_project_missing":
        return t("sales:orders.problems.approvalProject");
      case "over_shipment":
        return t("sales:orders.problems.overShipment", {
          item,
          total: amount("total"),
          ordered: amount("ordered"),
        });
      case "line_closed_short":
        return t("sales:orders.problems.lineClosedShort", {
          line: value("line"),
        });
      case "lines_to_ship":
        return t("sales:orders.problems.linesToShip", { count });
      case "lines_to_invoice":
        return t("sales:orders.problems.linesToInvoice", { count });
      case "work_open":
        return t("sales:orders.problems.workOpen", { count });
      case "work_over_order":
        return t("sales:orders.problems.workOverOrder", {
          item,
          total: amount("total"),
          ordered: amount("ordered"),
        });
      case "options_not_chosen":
        return t("sales:orders.problems.optionsNotChosen", { item });
      case "options_on_request":
        return t("sales:orders.problems.optionsOnRequest", { item });
      case "recently_sent":
        return t("sales:orders.problems.recentlySent", { to: value("to") });
      case "email_off":
        return t("sales:orders.problems.emailOff");
      case "task_without_cancelled_column":
        return t("sales:orders.problems.taskWithoutCancelledColumn", {
          task: value("task"),
        });
      default:
        // A work order cancelled with the order asks its own questions.
        if (problem.target?.type === "work_order") {
          return t("sales:orders.problems.ofWorkOrder", {
            order: value("order"),
            text: ofWorkOrder(problem),
          });
        }
        return ofCustomer(problem) ?? ofStock(problem);
    }
  };
}

/** A failed write in words; answers the API gives as JSON get our text. */
export function useSalesOrderError() {
  const { t } = useTranslation();
  const describe = useSalesOrderProblem();
  return (caught: unknown): string => {
    const preflight = readPreflight(caught);
    if (preflight) return preflight.problems.map(describe).join(" ");
    if (readStatusConflict(caught)) return t("sales:orders.toast.movedOn");
    return errorText(caught, t("sales:orders.toast.failed"));
  };
}

/** Names for the fields an edit changed, as the history lists them. */
function useFieldNames() {
  const { t } = useTranslation();
  const names: Record<string, string> = {
    customer: t("sales:orders.fields.customer"),
    customerId: t("sales:orders.fields.customer"),
    contactId: t("sales:orders.fields.contact"),
    shipToId: t("sales:orders.fields.shipTo"),
    billToId: t("sales:orders.fields.billTo"),
    customerPo: t("sales:orders.fields.customerPo"),
    ownerId: t("sales:orders.fields.owner"),
    currency: t("sales:orders.fields.currency"),
    taxPercent: t("sales:orders.fields.taxPercent"),
    orderDate: t("sales:orders.fields.orderDate"),
    promisedDate: t("sales:orders.fields.promisedDate"),
    siteId: t("sales:orders.fields.site"),
    terms: t("sales:orders.fields.terms"),
    customerNotes: t("sales:orders.fields.customerNotes"),
    internalNotes: t("sales:orders.fields.internalNotes"),
    fields: t("sales:orders.history.changed"),
    lines: t("sales:orders.lines.title"),
    kind: t("sales:orders.lines.kind"),
    itemId: t("sales:orders.lines.item"),
    description: t("sales:orders.lines.description"),
    customerPartNumber: t("sales:orders.lines.customerPart"),
    unitId: t("sales:orders.lines.unit"),
    quantity: t("sales:orders.lines.quantity"),
    unitPrice: t("sales:orders.lines.unitPrice"),
    discountPercent: t("sales:orders.lines.discount"),
    fulfilment: t("sales:orders.lines.fulfilment"),
    note: t("sales:orders.lines.note"),
  };
  return (field: string): string | null => names[field] ?? null;
}

/** How the shared history tells an order's own steps. */
export function useSalesOrderHistory() {
  const { t } = useTranslation();
  const statuses = useSalesOrderStatusLabels();
  const fieldName = useFieldNames();
  const list = (value: string) =>
    value
      .split(", ")
      .map((name) => fieldName(name) ?? name)
      .join(", ");

  const describeAction = (
    action: string,
    changes: Record<string, unknown>,
  ): string | null => {
    const line = text(changes.line);
    const reason = text(changes.reason);
    const why = (said: string) =>
      reason ? t("sales:orders.history.why", { said, reason }) : said;
    switch (action) {
      case "lines_added": {
        const added = Array.isArray(changes.lines) ? changes.lines : [];
        return added.length === 1
          ? t("sales:orders.history.lineAdded", { line: text(added[0]) })
          : t("sales:orders.history.linesAdded", { count: added.length });
      }
      case "line_updated":
        return t("sales:orders.history.lineUpdated", { line });
      case "line_removed":
        return t("sales:orders.history.lineRemoved", { line });
      case "confirmed":
        return t("sales:orders.history.confirmed");
      case "lines_approved":
        return t("sales:orders.history.linesApproved");
      case "approval_requested":
        return t("sales:orders.history.approvalRequested", {
          policy: text(changes.policy),
        });
      case "approval_not_asked":
        return t("sales:orders.history.approvalNotAsked");
      case "approval_withdrawn":
        return t("sales:orders.history.approvalWithdrawn");
      case "approval_rejected":
        return t("sales:orders.history.approvalRejected");
      case "approval_changes_requested":
        return t("sales:orders.history.approvalChanges");
      case "approval_cancelled":
      case "approval_lost":
        return t("sales:orders.history.approvalEnded");
      case "confirm_stopped":
        return t("sales:orders.history.confirmStopped");
      case "shipped":
        return t("sales:orders.history.shipped", {
          shipment: text(changes.shipment),
        });
      case "shipment_taken_back":
        return t("sales:orders.history.takenBack", {
          count: Number(changes.lines) || 0,
        });
      case "work_created": {
        const number = text(changes.number);
        return number
          ? t("sales:orders.history.workStarted", { line, number })
          : changes.kind === "purchase_request"
            ? t("sales:orders.history.requestMade", { line })
            : t("sales:orders.history.taskMade", { line });
      }
      case "line_closed_short":
        return why(t("sales:orders.history.lineClosed", { line }));
      case "line_opened":
        return t("sales:orders.history.lineOpened", { line });
      case "closed":
        return t("sales:orders.history.closed");
      case "cancelled":
        return why(t("sales:orders.history.cancelled"));
      case "reopened":
        return t("sales:orders.history.reopened");
      case "sent":
        return t("sales:orders.history.sent", { to: text(changes.to) });
      case "send_failed":
        return t("sales:orders.history.sendFailed");
      case "link_created":
        return t("sales:orders.history.linkCreated");
      case "link_revoked":
        return t("sales:orders.history.linkRevoked");
      default:
        return null;
    }
  };

  /** A warning somebody accepted. */
  const describeWarning = (code: string): string | null => {
    switch (code) {
      case "customer_po_used":
        return t("sales:orders.warnings.customerPoUsed");
      case "price_missing":
        return t("sales:orders.warnings.priceMissing");
      case "item_obsolete":
        return t("sales:orders.warnings.itemObsolete");
      case "item_draft":
        return t("sales:orders.warnings.itemDraft");
      case "short_stock":
        return t("sales:orders.warnings.shortStock");
      case "over_shipment":
        return t("sales:orders.warnings.overShipment");
      case "over_invoice":
        return t("sales:orders.warnings.overInvoice");
      case "lines_to_ship":
        return t("sales:orders.warnings.linesToShip");
      case "lines_to_invoice":
        return t("sales:orders.warnings.linesToInvoice");
      case "work_open":
        return t("sales:orders.warnings.workOpen");
      case "work_over_order":
        return t("sales:orders.warnings.workOverOrder");
      case "options_not_chosen":
        return t("sales:orders.warnings.optionsNotChosen");
      case "options_on_request":
        return t("sales:orders.warnings.optionsOnRequest");
      case "recently_sent":
        return t("sales:orders.warnings.recentlySent");
      default:
        return null;
    }
  };

  return {
    describeAction,
    describeWarning,
    describeField: fieldName,
    describeValue: (field: string, value: string): string | null => {
      if (field === "status")
        return statuses[value as SalesOrderStatus] ?? null;
      // An edit keeps only which fields changed, never an amount.
      return field === "fields" ? list(value) : null;
    },
  };
}

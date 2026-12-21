import { addDecimal, compareDecimal, roundDecimal } from "@margaya/apps";
import type { SalesLineKind, SalesOrderStatus } from "../database/schema";
import { type SalesTotals, salesTotals } from "../sales/money";
import { defineStatusMachine } from "../utils/posting";

// Pure rules of a sales order: its status machine, the status its line
// counters give, what may still ship or be invoiced, and what it is worth.

export type CountedLine = {
  kind: SalesLineKind;
  quantity: string;
  shippedQuantity: string;
  invoicedQuantity: string;
  closedShortAt: Date | null;
};
type PricedLine = CountedLine & {
  unitPrice: string;
  discountPercent: string;
  // The line's tax code and the rate it kept; null: the order's.
  taxRate?: string | null;
  taxCodeId?: string | null;
  taxCode?: string | null;
};

/** Confirmed and not closed: the statuses the line counters decide. */
export const OPEN_STATUSES = [
  "open",
  "partly_shipped",
  "shipped",
] as const satisfies readonly SalesOrderStatus[];

export function isOpenStatus(status: SalesOrderStatus): boolean {
  return (OPEN_STATUSES as readonly string[]).includes(status);
}

const isZero = (value: string) => compareDecimal(value, "0") === 0;
const larger = (a: string, b: string) => (compareDecimal(a, b) >= 0 ? a : b);

/** Nothing more of it will ship. A charge never ships at all. */
export function isLineShipped(line: CountedLine): boolean {
  return (
    line.kind === "charge" ||
    line.closedShortAt !== null ||
    compareDecimal(line.shippedQuantity, line.quantity) >= 0
  );
}

/** What is still to ship, never below zero. */
export function quantityToShip(line: CountedLine): string {
  if (isLineShipped(line)) return "0";
  return addDecimal(line.quantity, `-${line.shippedQuantity}`);
}

/**
 * What the customer pays for: everything ordered, or, once the line was
 * closed short, only what left (or was invoiced already).
 */
export function billableQuantity(line: CountedLine): string {
  return roundDecimal(
    line.closedShortAt
      ? larger(line.shippedQuantity, line.invoicedQuantity)
      : line.quantity,
  );
}

/** What is still to invoice, never below zero. */
export function quantityToInvoice(line: CountedLine): string {
  const left = addDecimal(billableQuantity(line), `-${line.invoicedQuantity}`);
  return compareDecimal(left, "0") > 0 ? left : "0";
}

const nothingShipped = (lines: readonly CountedLine[]) =>
  lines.every((line) => isZero(line.shippedQuantity));

/** A confirmed order's status, from its lines alone. */
export function shippingStatus(
  lines: readonly CountedLine[],
): (typeof OPEN_STATUSES)[number] {
  if (lines.length > 0 && lines.every(isLineShipped)) return "shipped";
  return nothingShipped(lines) ? "open" : "partly_shipped";
}

export function orderTotals(
  order: { currency: string; taxPercent: string },
  lines: readonly PricedLine[],
): SalesTotals {
  return salesTotals(
    lines.map((line) => ({
      quantity: billableQuantity(line),
      unitPrice: line.unitPrice,
      discountPercent: line.discountPercent,
      taxRate: line.taxRate ?? null,
      taxCodeId: line.taxCodeId ?? null,
      taxCode: line.taxCode ?? null,
    })),
    order.taxPercent,
    order.currency,
  );
}

const UPDATE = { sales_order: ["update"] };
const CONFIRM = { sales_order: ["confirm"] };
const CLOSE = { sales_order: ["close"] };

export const orderMachine = defineStatusMachine({
  name: "sales_order",
  states: [
    "draft",
    "in_approval",
    "open",
    "partly_shipped",
    "shipped",
    "closed",
    "cancelled",
  ],
  groups: { open: [...OPEN_STATUSES], done: ["closed", "cancelled"] },
  actions: {
    // Everything on it, the customer included.
    edit: { from: ["draft"], to: "draft", permission: UPDATE },
    delete: {
      from: ["draft"],
      to: "draft",
      permission: { sales_order: ["delete"] },
    },
    // An open order whose new lines still need approval is confirmed again.
    confirm: {
      from: ["draft", ...OPEN_STATUSES],
      to: "open",
      permission: CONFIRM,
    },
    withdraw: { from: ["in_approval"], to: "draft", permission: CONFIRM },
    // New lines, promised dates and notes: all that changes once confirmed.
    add_lines: {
      from: ["draft", ...OPEN_STATUSES],
      to: "open",
      permission: UPDATE,
    },
    set_dates: { from: [...OPEN_STATUSES], to: "open", permission: UPDATE },
    make: { from: ["open", "partly_shipped"], to: "open", permission: UPDATE },
    ship: {
      from: ["open", "partly_shipped"],
      to: "partly_shipped",
      permission: CONFIRM,
    },
    invoice: {
      from: [...OPEN_STATUSES],
      to: "open",
      permission: { sales_invoice: ["create"] },
    },
    short_close: { from: [...OPEN_STATUSES], to: "shipped", permission: CLOSE },
    send: { from: [...OPEN_STATUSES], to: "open", permission: CONFIRM },
    share: { from: [...OPEN_STATUSES], to: "open", permission: CONFIRM },
    close: { from: [...OPEN_STATUSES], to: "closed", permission: CLOSE },
    cancel: { from: ["open"], to: "cancelled", permission: CLOSE },
    reopen: { from: ["closed", "cancelled"], to: "open", permission: CLOSE },
  },
});
export type OrderAction = keyof typeof orderMachine.actions;

export type OrderState = {
  status: SalesOrderStatus;
  /**
   * An open order that now costs more than was approved. Nothing more of it
   * ships or is invoiced until that is settled.
   */
  needsApproval: boolean;
};

export function stateAllows(
  action: OrderAction,
  order: OrderState,
  lines: readonly CountedLine[],
): boolean {
  const from = orderMachine.actions[action].from as readonly string[];
  if (!from.includes(order.status)) return false;
  switch (action) {
    case "confirm":
      return order.status === "draft" || order.needsApproval;
    case "ship":
      return !order.needsApproval && lines.some((line) => !isLineShipped(line));
    case "invoice":
      return (
        !order.needsApproval &&
        lines.some((line) => !isZero(quantityToInvoice(line)))
      );
    case "make":
      return lines.some((line) => !isLineShipped(line));
    case "send":
    case "share":
      return !order.needsApproval;
    case "cancel":
      return lines.every(
        (line) => isZero(line.shippedQuantity) && isZero(line.invoicedQuantity),
      );
    default:
      return true;
  }
}

export function allowedOrderActions(
  order: OrderState,
  lines: readonly CountedLine[],
  can: (permission: Record<string, string[]>) => boolean,
): OrderAction[] {
  return (orderMachine.actionNames as readonly OrderAction[]).filter(
    (action) =>
      stateAllows(action, order, lines) &&
      can(orderMachine.actions[action].permission as Record<string, string[]>),
  );
}

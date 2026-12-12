import { addDecimal, compareDecimal } from "@margaya/apps";
import { and, eq, ne, notInArray, sql } from "drizzle-orm";
import {
  customerProblems,
  loadCustomer,
  postalAddresses,
} from "../customer/service";
import db from "../database";
import { salesOrderTable } from "../database/schema";
import { stockLevels } from "../inventory/balances";
import {
  type Executor,
  loadStockItems,
  type StockItem,
  stockItemLabel,
} from "../inventory/catalog";
import { isInventoryAppOn } from "../inventory/platform";
import { salesRuleProblems } from "../sales/rules";
import { salesSettings } from "../sales/settings";
import {
  assertPreflight,
  type PostingContext,
  type PostingProblem,
} from "../utils/posting";
import { workspaceToday } from "../utils/timezone";
import {
  acknowledgeInHistory,
  assertAllowed,
  type OrderCall,
  onOrder,
  publishStatusChange,
} from "./action";
import { approvalProblems, askForApproval, claimForApproval } from "./approval";
import {
  announceOrder,
  loadOrder,
  loadOrderLines,
  neededApproval,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import { orderTotals, quantityToShip } from "./status";
import { ORDER_LINE_TARGET } from "./types";

// Confirming an order: one check of everything at once, then either the order
// is open or it waits for an approval first. What the customer agreed to is
// fixed here: the addresses are copied onto the order and the total approved
// is remembered, so lines added later ask again only when they cost more.

const lineTarget = (line: OrderLineRow) => ({
  type: ORDER_LINE_TARGET,
  id: line.id,
});

const labelOf = (line: OrderLineRow, items: ReadonlyMap<string, StockItem>) => {
  const item = line.itemId ? items.get(line.itemId) : undefined;
  return item ? stockItemLabel(item) : line.description;
};

/** Lines from stock that nothing on the shelf covers now. Never blocks. */
export async function stockProblems(
  executor: Executor,
  order: Pick<OrderRow, "workspaceId" | "siteId">,
  lines: readonly OrderLineRow[],
  items: ReadonlyMap<string, StockItem>,
): Promise<PostingProblem[]> {
  const wanted = new Map<string, { quantity: string; line: OrderLineRow }>();
  for (const line of lines) {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    if (!item || item.tracking === "none" || line.fulfilment !== "stock") {
      continue;
    }
    const known = wanted.get(item.id);
    wanted.set(item.id, {
      quantity: addDecimal(known?.quantity ?? "0", quantityToShip(line)),
      line: known?.line ?? line,
    });
  }
  if (wanted.size === 0 || !(await isInventoryAppOn(order.workspaceId))) {
    return [];
  }
  const available = new Map<string, string>();
  for (const level of await stockLevels(executor, {
    workspaceId: order.workspaceId,
    itemIds: [...wanted.keys()],
    ...(order.siteId ? { siteId: order.siteId } : {}),
  })) {
    available.set(
      level.itemId,
      addDecimal(available.get(level.itemId) ?? "0", level.available),
    );
  }
  return [...wanted].flatMap(([itemId, { quantity, line }]) => {
    const here = available.get(itemId) ?? "0";
    if (compareDecimal(here, quantity) >= 0) return [];
    const item = items.get(itemId);
    const label = labelOf(line, items);
    const unit = item?.unitCode ?? "";
    return [
      {
        code: "short_stock",
        severity: "warn" as const,
        message: `${label}: ${quantity} ${unit} wanted, ${here} ${unit} available.`,
        values: { item: label, wanted: quantity, available: here, unit },
        target: lineTarget(line),
      },
    ];
  });
}

/**
 * What stops or questions confirming `lines`: all of a draft's, or the ones
 * added to an open order. Never names a price.
 */
export async function confirmProblems(
  executor: Executor,
  order: OrderRow,
  lines: readonly OrderLineRow[],
): Promise<PostingProblem[]> {
  const { workspaceId } = order;
  const customer = await loadCustomer(executor, workspaceId, order.customerId);
  const problems: PostingProblem[] = customerProblems(customer, "commit");
  if (lines.length === 0) {
    problems.push({
      code: "no_lines",
      severity: "block",
      message: "Add a line first.",
    });
    return problems;
  }
  const items = await loadStockItems(
    executor,
    workspaceId,
    lines.flatMap((line) => line.itemId ?? []),
  );
  const settings = await salesSettings(executor, workspaceId);
  if (settings.requireCustomerPo && !order.customerPo) {
    problems.push({
      code: "customer_po_missing",
      severity: "block",
      message: "Enter the customer's order number first.",
    });
  }
  if (settings.requirePromisedDate && !order.promisedDate) {
    for (const line of lines) {
      if (line.kind === "charge" || line.promisedDate) continue;
      const label = labelOf(line, items);
      problems.push({
        code: "promised_date_missing",
        severity: "block",
        message: `${label} has no promised date.`,
        values: { item: label },
        target: lineTarget(line),
      });
    }
  }
  if (order.customerPo && !order.confirmedAt) {
    const [same] = await executor
      .select({ number: salesOrderTable.number })
      .from(salesOrderTable)
      .where(
        and(
          eq(salesOrderTable.workspaceId, workspaceId),
          eq(salesOrderTable.customerId, order.customerId),
          ne(salesOrderTable.id, order.id),
          notInArray(salesOrderTable.status, ["draft", "cancelled"]),
          sql`lower(btrim(${salesOrderTable.customerPo})) = lower(btrim(${order.customerPo}))`,
        ),
      )
      .limit(1);
    if (same) {
      problems.push({
        code: "customer_po_used",
        severity: "warn",
        message: `${same.number} has the customer's order number ${order.customerPo} already.`,
        values: { order: same.number, customerPo: order.customerPo },
      });
    }
  }
  for (const line of lines) {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    const label = labelOf(line, items);
    const about = { values: { item: label }, target: lineTarget(line) };
    if (compareDecimal(line.unitPrice, "0") === 0) {
      problems.push({
        code: "price_missing",
        severity: "warn",
        message: `${label} has no price.`,
        ...about,
      });
    }
    if (!item) continue;
    if (!item.active || item.revisionStatus === "obsolete") {
      problems.push({
        code: "item_obsolete",
        severity: "warn",
        message: `${label} is no longer in use.`,
        ...about,
      });
    } else if (item.revisionStatus === "draft") {
      problems.push({
        code: "item_draft",
        severity: "warn",
        message: `${label} is still a draft revision.`,
        ...about,
      });
    }
  }
  problems.push(
    ...(await stockProblems(executor, order, lines, items)),
    ...(await salesRuleProblems(executor, {
      workspaceId,
      customerId: customer.id,
      customerType: customer.type,
      lines,
    })),
  );
  return problems;
}

/** The addresses to copy onto the order now. */
export async function copiedAddresses(
  executor: Executor,
  order: Pick<OrderRow, "workspaceId" | "shipToId" | "billToId">,
) {
  const found = await postalAddresses(executor, order.workspaceId, [
    order.shipToId,
    order.billToId,
  ]);
  return {
    shipTo: (order.shipToId && found.get(order.shipToId)) || null,
    billTo: (order.billToId && found.get(order.billToId)) || null,
  };
}

/**
 * Opens the order, or takes the total of its new lines as approved. The
 * caller holds the order's lock and has done the checks.
 */
export async function writeConfirm(
  context: PostingContext,
  input: {
    before: OrderRow;
    lines: readonly OrderLineRow[];
    userId: string | null;
    approved: boolean;
  },
): Promise<OrderRow> {
  const { tx } = context;
  const { before, userId } = input;
  const { total } = orderTotals(before, input.lines);
  const first = !before.confirmedAt;
  const { order } = await saveOrder(tx, before, {
    // saveOrder works out how much has shipped already.
    status: "open",
    approvedTotal: total,
    ...(first
      ? {
          confirmedAt: new Date(),
          confirmedBy: userId,
          orderDate:
            before.orderDate ?? (await workspaceToday(before.workspaceId, tx)),
          ...(await copiedAddresses(tx, before)),
        }
      : {}),
  });
  await orderHistory(
    tx,
    order,
    first ? "confirmed" : "lines_approved",
    userId,
    {
      ...(input.approved ? { approved: true } : {}),
    },
  );
  announceOrder(context, order);
  publishStatusChange(context, before, order, userId);
  return order;
}

export type ConfirmResult = {
  /** "in_approval" when somebody must approve it first. */
  outcome: "confirmed" | "in_approval";
};

/** What the confirm dialog shows: problems, and who must approve. */
export async function checkConfirm(input: {
  workspaceId: string;
  orderId: string;
}) {
  const order = await loadOrder(db, input.workspaceId, input.orderId);
  const lines = await loadOrderLines(db, order.id);
  const needed = await neededApproval(db, order, lines);
  return {
    problems: [
      ...(await confirmProblems(db, order, lines)),
      ...(needed ? await approvalProblems(order.workspaceId) : []),
    ],
    approval: needed ? { policyName: needed.policy.policyName } : null,
  };
}

/** Confirms the order, or asks for the approval it needs first. */
export async function confirmOrder(
  call: Omit<OrderCall, "idempotencyKey"> & {
    acknowledgedWarnings?: readonly string[];
  },
): Promise<ConfirmResult> {
  const { userId } = call;
  const { result } = await onOrder(
    call,
    "order_confirm",
    async (order, lines, context): Promise<ConfirmResult> => {
      const { tx } = context;
      await assertAllowed(tx, "confirm", order, lines);
      const needed = await neededApproval(tx, order, lines);
      const { acknowledged } = assertPreflight(
        [
          // The lines of an open order were checked when they were added.
          ...(order.confirmedAt
            ? customerProblems(
                await loadCustomer(tx, order.workspaceId, order.customerId),
                "commit",
              )
            : await confirmProblems(tx, order, lines)),
          ...(needed ? await approvalProblems(order.workspaceId, tx) : []),
        ],
        call.acknowledgedWarnings,
      );
      await acknowledgeInHistory(tx, order, userId, acknowledged);
      if (needed) {
        await claimForApproval(context, {
          order,
          userId,
          policyName: needed.policy.policyName,
        });
        return { outcome: "in_approval" };
      }
      await writeConfirm(context, {
        before: order,
        lines,
        userId,
        approved: false,
      });
      return { outcome: "confirmed" };
    },
  );
  if (result.outcome === "in_approval") await askForApproval(call);
  return result;
}

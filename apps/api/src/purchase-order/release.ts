import { compareDecimal, divideDecimal, multiplyDecimal } from "@margaya/apps";
import { and, eq, inArray } from "drizzle-orm";
import { requiredApprovalsFor } from "../approval-policy/service";
import db from "../database";
import {
  purchaseOrderRevisionTable,
  supplierItemTable,
} from "../database/schema";
import { purchaseBudgetProblems } from "../finance/budget";
import {
  type Executor,
  loadStockItems,
  stockItemLabel,
} from "../inventory/catalog";
import { PURCHASE_ORDER_RECORD_TYPE } from "../purchasing/types";
import { supplierOrderProblems } from "../supplier/lookup";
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
import { approvalProblems, askForApproval } from "./approval";
import {
  announceOrder,
  loadOrder,
  loadOrderLines,
  loadPurchasingRules,
  type OrderLineRow,
  type OrderRow,
  orderHistory,
  saveOrder,
} from "./core";
import { orderTotals } from "./money";
import { buildSnapshot } from "./snapshot";
import { isLineComplete } from "./status";

// Releasing an order: the first time, or after a change. A release writes a
// revision (what the supplier is told), and needs an approval first when the
// workspace's policy covers its total. A change that stays at or below the
// total already approved needs none.

const block = (
  code: string,
  message: string,
  extra: Partial<PostingProblem> = {},
): PostingProblem => ({ code, severity: "block", message, ...extra });

const lineTarget = (line: OrderLineRow) => ({
  type: "purchase_order_line",
  id: line.id,
});

/** What stops or questions a release. Never names a price. */
export async function releaseProblems(
  executor: Executor,
  order: OrderRow,
  lines: readonly OrderLineRow[],
): Promise<PostingProblem[]> {
  const { workspaceId, supplierId } = order;
  const problems = await supplierOrderProblems(executor, {
    workspaceId,
    supplierId,
  });
  if (lines.length === 0) {
    problems.push(block("no_lines", "Add at least one line first."));
    return problems;
  }
  const open = lines.filter((line) => !isLineComplete(line));
  const rules = await loadPurchasingRules(executor, workspaceId);
  if (rules.requirePromisedDate && !order.promisedDate) {
    const missing = open.filter((line) => !line.promisedDate);
    if (missing.length > 0) {
      problems.push(
        block(
          "promised_date_missing",
          "This workspace needs a promised date before an order is released.",
          { values: { count: missing.length } },
        ),
      );
    }
  }
  const items = await loadStockItems(
    executor,
    workspaceId,
    open.flatMap((line) => line.itemId ?? []),
  );
  const supplierItems = new Map(
    items.size === 0
      ? []
      : (
          await executor
            .select()
            .from(supplierItemTable)
            .where(
              and(
                eq(supplierItemTable.supplierId, supplierId),
                inArray(supplierItemTable.itemId, [...items.keys()]),
              ),
            )
        ).map((row) => [row.itemId, row]),
  );
  for (const line of open) {
    const item = line.itemId ? items.get(line.itemId) : undefined;
    const label = item ? stockItemLabel(item) : line.description;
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
    const terms = supplierItems.get(item.id);
    if (!terms) continue;
    // Both sides in the item's own unit, compared before any division.
    const ordered = multiplyDecimal(line.quantity, line.conversionFactor, 12);
    const minimum = terms.minOrderQuantity;
    if (
      minimum &&
      compareDecimal(
        ordered,
        multiplyDecimal(minimum, terms.conversionFactor, 12),
        12,
      ) < 0
    ) {
      problems.push({
        code: "below_minimum",
        severity: "warn",
        message: `${label}: the supplier's smallest order is ${divideDecimal(minimum, "1")}.`,
        values: { item: label, minimum: divideDecimal(minimum, "1") },
        target: lineTarget(line),
      });
    }
    const multiple = terms.orderMultiple;
    if (multiple) {
      const step = multiplyDecimal(multiple, terms.conversionFactor, 12);
      const times = divideDecimal(ordered, step, 0);
      if (compareDecimal(multiplyDecimal(times, step, 12), ordered, 12) !== 0) {
        problems.push({
          code: "not_a_multiple",
          severity: "warn",
          message: `${label}: the supplier sells it in steps of ${divideDecimal(multiple, "1")}.`,
          values: { item: label, multiple: divideDecimal(multiple, "1") },
          target: lineTarget(line),
        });
      }
    }
  }
  // Over the project's budget warns or blocks, as the setting says.
  problems.push(...(await purchaseBudgetProblems(executor, order)));
  return problems;
}

export function currentTotal(order: OrderRow, lines: readonly OrderLineRow[]) {
  return orderTotals({ ...order, lines }).total;
}

const aboveApproved = (order: OrderRow, total: string) =>
  order.approvedTotal === null ||
  compareDecimal(total, order.approvedTotal, 4) > 0;

/**
 * A change within the total that was already approved. The room a line closed
 * short leaves can be used, because opening that line again is refused once
 * the order would cost more than approved.
 */
function coveredByApproval(
  order: OrderRow,
  lines: readonly OrderLineRow[],
): boolean {
  return order.amending && !aboveApproved(order, currentTotal(order, lines));
}

/** Whether a released order with these lines would cost more than approved. */
export async function exceedsApproval(
  executor: Executor,
  order: OrderRow,
  lines: readonly OrderLineRow[],
): Promise<boolean> {
  const total = currentTotal(order, lines);
  if (!aboveApproved(order, total)) return false;
  return (await approvalPolicyFor(executor, order, total)) !== null;
}

const approvalPolicyFor = (
  executor: Executor,
  order: OrderRow,
  amount: string,
) =>
  requiredApprovalsFor(executor, {
    workspaceId: order.workspaceId,
    recordType: PURCHASE_ORDER_RECORD_TYPE,
    amount,
    currency: order.currency,
  });

/** The approval this release needs now, or null. */
export async function neededApproval(
  executor: Executor,
  order: OrderRow,
  lines: readonly OrderLineRow[],
) {
  if (coveredByApproval(order, lines)) return null;
  const total = currentTotal(order, lines);
  const policy = await approvalPolicyFor(executor, order, total);
  return policy ? { policy, total } : null;
}

/**
 * Writes the release: the next revision, its snapshot and the open status.
 * The caller holds the order's lock and has done the checks.
 */
export async function writeRelease(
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
  const total = currentTotal(before, input.lines);
  const revision = before.revision + 1;
  const covered = !input.approved && coveredByApproval(before, input.lines);
  const { order, lines } = await saveOrder(tx, before, {
    // saveOrder works out how much has arrived already.
    status: "released",
    revision,
    amending: false,
    changeReason: null,
    approvedTotal: covered ? before.approvedTotal : total,
    orderDate:
      before.orderDate ?? (await workspaceToday(before.workspaceId, tx)),
    releasedAt: new Date(),
    releasedBy: userId,
    // Every revision is confirmed again.
    acknowledgedAt: null,
    acknowledgedBy: null,
    acknowledgementNote: null,
  });
  await tx.insert(purchaseOrderRevisionTable).values({
    workspaceId: order.workspaceId,
    orderId: order.id,
    revision,
    snapshot: await buildSnapshot(tx, order, lines),
    total: order.total,
    reason: before.changeReason,
    createdBy: userId,
  });
  await orderHistory(tx, order, "released", userId, {
    revision,
    ...(input.approved ? { approved: true } : {}),
    ...(before.changeReason ? { reason: before.changeReason } : {}),
  });
  announceOrder(context, order);
  publishStatusChange(context, before, order, userId);
  return order;
}

export type ReleaseResult = {
  /** "in_approval" when somebody must approve it first. */
  outcome: "released" | "in_approval";
};

/** What the release dialog shows: problems, and who must approve. */
export async function checkRelease(input: {
  workspaceId: string;
  orderId: string;
}) {
  const order = await loadOrder(db, input.workspaceId, input.orderId);
  const lines = await loadOrderLines(db, order.id);
  const needed = await neededApproval(db, order, lines);
  return {
    problems: [
      ...(await releaseProblems(db, order, lines)),
      ...(needed ? await approvalProblems(order.workspaceId) : []),
    ],
    approval: needed ? { policyName: needed.policy.policyName } : null,
  };
}

/**
 * Releases the order, or asks for the approval it needs first. `reason` is
 * kept with the revision of a changed order.
 */
export async function releaseOrder(
  call: Omit<OrderCall, "idempotencyKey"> & {
    reason?: string | null;
    acknowledgedWarnings?: readonly string[];
  },
): Promise<ReleaseResult> {
  const { result } = await onOrder(
    call,
    "order_release",
    async (order, lines, context) => {
      const { tx } = context;
      assertAllowed("release", order, lines);
      const needed = await neededApproval(tx, order, lines);
      const { acknowledged } = assertPreflight(
        [
          ...(await releaseProblems(tx, order, lines)),
          ...(needed ? await approvalProblems(order.workspaceId, tx) : []),
        ],
        call.acknowledgedWarnings,
      );
      const before = {
        ...order,
        changeReason: call.reason?.trim() || order.changeReason,
      };
      await acknowledgeInHistory(tx, order, call.userId, acknowledged);
      if (!needed) {
        await writeRelease(context, {
          before,
          lines,
          userId: call.userId,
          approved: false,
        });
        return { outcome: "released" as const };
      }
      // Claimed here, so a second press finds the order in approval and
      // stops; the task and the request follow once this is committed.
      const { order: waiting } = await saveOrder(tx, order, {
        status: "in_approval",
        approvalRequestId: null,
        changeReason: before.changeReason,
        updatedBy: call.userId,
      });
      await orderHistory(tx, order, "approval_requested", call.userId, {
        policy: needed.policy.policyName,
      });
      announceOrder(context, order);
      publishStatusChange(context, order, waiting, call.userId);
      return { outcome: "in_approval" as const };
    },
  );
  if (result.outcome === "in_approval") {
    await askForApproval({
      workspaceId: call.workspaceId,
      orderId: call.orderId,
      userId: call.userId,
    });
  }
  return result;
}

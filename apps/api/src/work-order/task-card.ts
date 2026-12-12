import { and, eq } from "drizzle-orm";
import {
  productionStatusColumnTable,
  type WorkOrderPriority,
  type WorkOrderStatus,
} from "../database/schema";
import { type LandingColumn, landingColumns } from "../task/landing";
import { moveRecordCard } from "../task/move-card";
import { completedColumn, entryColumn } from "../task/scope";
import type { PostingContext, Transaction } from "../utils/posting";
import { startOfLocalDayUtc } from "../utils/timezone";
import { TASK_PRIORITY } from "./status";

// The order's card on the board. It follows the order; dragging it never
// changes the order.

/**
 * The column a card goes to when nobody mapped one: the first one of the
 * kind that fits. Null leaves the card where it is.
 */
export function usualColumn(
  columns: readonly LandingColumn[],
  status: WorkOrderStatus,
): LandingColumn | null {
  const first = (group: string) =>
    [...columns]
      .sort((a, b) => a.position - b.position)
      .find((column) => column.group === group) ?? null;
  switch (status) {
    case "draft":
      return first("backlog") ?? entryColumn(columns);
    case "released":
      return first("unstarted");
    case "in_progress":
      return first("started");
    case "completed":
    case "closed":
      return completedColumn(columns);
    case "cancelled":
      return first("cancelled");
    default:
      return null;
  }
}

/**
 * Where the card goes for a status: the mapped column, else the usual one. A
 * column that asks for an approval is never entered this way.
 */
export async function columnFor(
  tx: Pick<Transaction, "select">,
  projectId: string,
  status: WorkOrderStatus,
): Promise<{ column: LandingColumn; mapped: boolean } | null> {
  const columns = (await landingColumns(tx, projectId)).filter(
    (column) => !column.requiresApproval,
  );
  const [mapping] = await tx
    .select({ columnId: productionStatusColumnTable.columnId })
    .from(productionStatusColumnTable)
    .where(
      and(
        eq(productionStatusColumnTable.projectId, projectId),
        eq(productionStatusColumnTable.status, status),
      ),
    )
    .limit(1);
  const mapped = columns.find((column) => column.id === mapping?.columnId);
  if (mapped) return { column: mapped, mapped: true };
  const usual = usualColumn(columns, status);
  return usual ? { column: usual, mapped: false } : null;
}

/** Moves the order's card to the column of its new status. */
export async function moveCard(
  context: PostingContext,
  input: {
    taskId: string;
    projectId: string;
    status: WorkOrderStatus;
    userId: string | null;
  },
): Promise<void> {
  const target = await columnFor(context.tx, input.projectId, input.status);
  await moveRecordCard(context, {
    taskId: input.taskId,
    projectId: input.projectId,
    userId: input.userId,
    column: target?.column ?? null,
    // Without a mapping a card already among the right columns stays there.
    stayInGroup: !target?.mapped,
  });
}

export function cardTitle(number: string, itemName: string): string {
  return `${number} ${itemName}`.slice(0, 500);
}

/** The task's fields that repeat the order's. */
export function cardFields(
  order: {
    priority: WorkOrderPriority;
    startDate: string | null;
    dueDate: string | null;
  },
  timezone: string,
) {
  return {
    priority: TASK_PRIORITY[order.priority],
    startDate: order.startDate
      ? startOfLocalDayUtc(order.startDate, timezone)
      : null,
    dueDate: order.dueDate ? startOfLocalDayUtc(order.dueDate, timezone) : null,
  };
}

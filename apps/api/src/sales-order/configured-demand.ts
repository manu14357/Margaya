import { and, eq, inArray, sql } from "drizzle-orm";
import {
  columnTable,
  itemConfigurationUseTable,
  salesOrderLineTable,
  salesOrderTable,
  salesOrderWorkTable,
  taskTable,
  workOrderTable,
} from "../database/schema";
import type { Executor } from "../inventory/catalog";
import { isOpenOrder, lineStillToShip } from "./queries";

/**
 * The items that open orders sell with chosen options and that nobody works
 * on enough yet. Planning counts an item, not its options, so an order it
 * made for one of these would get every optional part and step.
 */
export async function itemsWithConfiguredDemand(
  executor: Executor,
  workspaceId: string,
  itemIds: readonly string[],
): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  // Cancelled work counts for nothing, as in make.ts.
  const working = sql`(
    select coalesce(sum(${salesOrderWorkTable.quantity}), 0)
    from ${salesOrderWorkTable}
    join ${taskTable} on ${taskTable.id} = ${salesOrderWorkTable.taskId}
    left join ${columnTable} on ${columnTable.id} = ${taskTable.columnId}
    left join ${workOrderTable} on ${workOrderTable.id} = ${salesOrderWorkTable.workOrderId}
    where ${salesOrderWorkTable.lineId} = ${salesOrderLineTable.id}
      and ${taskTable.deletedAt} is null
      and coalesce(${workOrderTable.status}, '') <> 'cancelled'
      and coalesce(${columnTable.group}, '') <> 'cancelled'
  )`;
  const rows = await executor
    .selectDistinct({ itemId: salesOrderLineTable.itemId })
    .from(salesOrderLineTable)
    .innerJoin(
      salesOrderTable,
      eq(salesOrderTable.id, salesOrderLineTable.orderId),
    )
    .innerJoin(
      itemConfigurationUseTable,
      and(
        eq(itemConfigurationUseTable.recordType, "sales_order_line"),
        eq(itemConfigurationUseTable.recordId, salesOrderLineTable.id),
      ),
    )
    .where(
      and(
        eq(salesOrderTable.workspaceId, workspaceId),
        isOpenOrder,
        lineStillToShip,
        inArray(salesOrderLineTable.itemId, [...new Set(itemIds)]),
        sql`${salesOrderLineTable.quantity} > ${working}`,
      ),
    );
  return new Set(rows.flatMap((row) => row.itemId ?? []));
}

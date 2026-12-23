import { addDecimal } from "@margaya/apps";
import { and, asc, eq, sql } from "drizzle-orm";
import db from "../database";
import {
  customerTable,
  salesOrderLineTable,
  salesOrderTable,
} from "../database/schema";
import { workspaceToday } from "../utils/timezone";
import { isOpenOrder, linePromised, lineStillToShip } from "./queries";

// What open sales orders still have to send of one item, for its stock tab.
// Quantities only, never a price.

const ORDERS = 20;

export async function itemDemand(workspaceId: string, itemId: string) {
  const lines = salesOrderLineTable;
  const orders = salesOrderTable;
  const left = sql<string>`trim_scale(sum(${lines.quantity} - ${lines.shippedQuantity}))::text`;
  const due = sql<string | null>`min(${linePromised})::text`;
  const today = await workspaceToday(workspaceId);
  const rows = await db
    .select({
      id: orders.id,
      number: orders.number,
      status: orders.status,
      customerName: customerTable.name,
      dueDate: due,
      quantity: left,
    })
    .from(lines)
    .innerJoin(orders, eq(orders.id, lines.orderId))
    .innerJoin(customerTable, eq(customerTable.id, orders.customerId))
    .where(
      and(
        eq(orders.workspaceId, workspaceId),
        eq(lines.itemId, itemId),
        isOpenOrder,
        lineStillToShip,
      ),
    )
    .groupBy(orders.id, customerTable.name)
    .orderBy(sql`${due} asc nulls last`, asc(orders.number));
  return {
    total: rows.reduce((sum, row) => addDecimal(sum, row.quantity), "0"),
    orders: rows.slice(0, ORDERS).map((row) => ({
      ...row,
      late: row.dueDate !== null && row.dueDate < today,
    })),
    more: Math.max(0, rows.length - ORDERS),
  };
}

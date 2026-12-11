import { roundDecimal } from "@margaya/apps";
import { and, asc, count, desc, eq, gte, isNull, sql } from "drizzle-orm";
import db from "../database";
import {
  itemTable,
  purchaseOrderLineTable,
  purchaseOrderTable,
  supplierTable,
  unitTable,
  userTable,
} from "../database/schema";
import { notHiddenProject } from "../project/visibility";
import { shiftDate } from "../utils/calendar-date";
import { workspaceToday } from "../utils/timezone";
import {
  isAwaitedOrder,
  isLateLine,
  isLateOrder,
  isOpenOrder,
  lineDueDate,
  type OrderReader,
} from "./queries";
import { itemNumber } from "./snapshot";
import { outstandingQuantity } from "./status";

// The purchasing dashboard: what is open, what is late and what was ordered
// by month and supplier. Sums use the order totals as saved (money.ts), one
// currency at a time: currencies are never added together.

const LATE_LINES = 20;
const TOP_SUPPLIERS = 10;
const SOON_DAYS = 7;

const orders = purchaseOrderTable;
const lines = purchaseOrderLineTable;

/** The first day of the month `months` before the one `today` is in. */
export function monthsBack(today: string, months: number): string {
  const [year = 0, month = 1] = today.split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 1 - months, 1));
  return first.toISOString().slice(0, 10);
}

export async function purchasingDashboard(
  reader: OrderReader,
  input: { months: number },
) {
  const { workspaceId } = reader;
  const today = await workspaceToday(workspaceId);
  const from = monthsBack(today, input.months - 1);
  const visible = and(
    eq(orders.workspaceId, workspaceId),
    notHiddenProject(orders.projectId, reader.hiddenProjectIds, {
      nullable: true,
    }),
  );
  const soon = shiftDate(today, SOON_DAYS);
  const total = sql<string>`trim_scale(sum(${orders.total}))::text`;
  // What was agreed with suppliers: released at least once, not called off.
  const ordered = and(
    visible,
    sql`${orders.revision} > 0 and ${orders.status} not in ('draft', 'cancelled')`,
    gte(orders.orderDate, from),
  );
  const month = sql<string>`to_char(${orders.orderDate}, 'YYYY-MM')`;

  const [statuses, [counts], lateLines, openValue, byMonth, bySupplier] =
    await Promise.all([
      db
        .select({ status: orders.status, count: count() })
        .from(orders)
        .where(visible)
        .groupBy(orders.status),
      db
        .select({
          open: sql<number>`count(*) filter (where ${isAwaitedOrder})::int`,
          late: sql<number>`count(*) filter (where ${isLateOrder(today)})::int`,
          unconfirmed: sql<number>`count(*) filter (where ${isAwaitedOrder} and ${isNull(orders.acknowledgedAt)})::int`,
          dueSoon: sql<number>`count(*) filter (where ${isOpenOrder} and exists (
            select 1 from ${lines}
            where ${lines.orderId} = ${orders.id}
              and ${lines.shortClosedAt} is null
              and ${lines.receivedQuantity} < ${lines.quantity}
              and ${lineDueDate} between ${today}::date and ${soon}::date
          ))::int`,
        })
        .from(orders)
        .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
        .where(visible),
      db
        .select({
          line: lines,
          orderId: orders.id,
          orderNumber: orders.number,
          supplierId: supplierTable.id,
          supplierName: supplierTable.name,
          buyerName: userTable.name,
          itemNumber: itemTable.number,
          itemRevision: itemTable.revision,
          unitCode: unitTable.code,
          dueDate: sql<string>`${lineDueDate}::text`,
        })
        .from(lines)
        .innerJoin(orders, eq(orders.id, lines.orderId))
        .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
        .leftJoin(userTable, eq(userTable.id, orders.buyerId))
        .leftJoin(itemTable, eq(itemTable.id, lines.itemId))
        .leftJoin(unitTable, eq(unitTable.id, lines.unitId))
        .where(and(visible, isLateLine(today)))
        .orderBy(asc(lineDueDate), asc(orders.number), asc(lines.position))
        .limit(LATE_LINES + 1),
      reader.prices
        ? db
            .select({ currency: orders.currency, total })
            .from(orders)
            .where(and(visible, isAwaitedOrder))
            .groupBy(orders.currency)
            .orderBy(asc(orders.currency))
        : null,
      reader.prices
        ? db
            .select({
              month,
              currency: orders.currency,
              orders: count(),
              total,
            })
            .from(orders)
            .where(ordered)
            .groupBy(month, orders.currency)
            .orderBy(asc(month))
        : null,
      reader.prices
        ? db
            .select({
              supplierId: orders.supplierId,
              name: supplierTable.name,
              currency: orders.currency,
              orders: count(),
              total,
            })
            .from(orders)
            .innerJoin(supplierTable, eq(supplierTable.id, orders.supplierId))
            .where(ordered)
            .groupBy(orders.supplierId, supplierTable.name, orders.currency)
            .orderBy(desc(sql`sum(${orders.total})`), asc(supplierTable.name))
        : null,
    ]);

  // The biggest suppliers of each currency, not the biggest numbers of all.
  const shown = new Map<string, number>();
  const suppliers = bySupplier?.filter((row) => {
    const taken = shown.get(row.currency) ?? 0;
    shown.set(row.currency, taken + 1);
    return taken < TOP_SUPPLIERS;
  });
  const statusCount = (status: string) =>
    statuses.find((row) => row.status === status)?.count ?? 0;
  const months: string[] = [];
  for (let back = input.months - 1; back >= 0; back -= 1) {
    months.push(monthsBack(today, back).slice(0, 7));
  }
  return {
    today,
    counts: {
      open: counts?.open ?? 0,
      late: counts?.late ?? 0,
      dueSoon: counts?.dueSoon ?? 0,
      unconfirmed: counts?.unconfirmed ?? 0,
      draft: statusCount("draft"),
      inApproval: statusCount("in_approval"),
    },
    pricesHidden: !reader.prices,
    openValue,
    months,
    spendByMonth: byMonth,
    spendBySupplier: suppliers ?? null,
    lateLines: lateLines.slice(0, LATE_LINES).map((row) => ({
      id: row.line.id,
      order: { id: row.orderId, number: row.orderNumber },
      supplier: { id: row.supplierId, name: row.supplierName },
      buyerName: row.buyerName,
      item: row.itemNumber
        ? itemNumber({
            number: row.itemNumber,
            revision: row.itemRevision ?? "",
          })
        : null,
      description: row.line.description,
      quantity: roundDecimal(row.line.quantity),
      outstandingQuantity: outstandingQuantity(row.line),
      unitCode: row.unitCode,
      dueDate: row.dueDate,
    })),
    moreLateLines: lateLines.length > LATE_LINES,
  };
}

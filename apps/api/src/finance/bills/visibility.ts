import { type SQL, sql } from "drizzle-orm";
import {
  purchaseOrderTable,
  supplierBillLineTable,
  supplierBillTable,
  supplierReturnTable,
} from "../../database/schema";

/**
 * Whether a row of supplier_bill belongs to one of the hidden projects:
 * through an order its lines name, and for a credit also through the bill it
 * corrects or the return it answers, since its own lines may name no order.
 */
export function onHiddenProject(hidden: Iterable<string>): SQL {
  const projects = sql.join(
    [...hidden].map((id) => sql`${id}`),
    sql`, `,
  );
  return sql`exists (
    select 1 from ${purchaseOrderTable} o
    where o.project_id in (${projects})
      and (
        o.id in (
          select l.order_id from ${supplierBillLineTable} l
          where l.bill_id in (${supplierBillTable.id}, ${supplierBillTable.creditedBillId})
        )
        or o.id = (
          select r.purchase_order_id from ${supplierReturnTable} r
          where r.id = ${supplierBillTable.supplierReturnId}
        )
      )
  )`;
}

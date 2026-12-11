import { and, desc, eq, ilike, inArray, or, type SQL, sql } from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  itemTable,
  projectTable,
  taskTable,
  workOrderTable,
} from "../database/schema";
import {
  PRODUCTION_APP_KEY,
  WORK_ORDER_RECORD_TYPE,
} from "../production/types";
import { escapeLikePattern } from "../search/like-pattern";
import { exportOrders, isLiveOrder, type OrderFilter } from "./queries";
import { filterFields } from "./schema";
import { travelerDocument } from "./traveler";

// Work orders for the shared record services: task links, history, files,
// search, favourites, scan, the CSV of the list and the traveler. The title
// is what the order makes. It shows to whoever sees its task's project.

const SEARCH_MAX = 50;

function selectOrders(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: workOrderTable.id,
      number: workOrderTable.number,
      itemNumber: itemTable.number,
      itemName: itemTable.name,
      status: workOrderTable.status,
      createdAt: workOrderTable.createdAt,
      projectId: taskTable.projectId,
    })
    .from(workOrderTable)
    .innerJoin(itemTable, eq(itemTable.id, workOrderTable.itemId))
    .innerJoin(taskTable, eq(taskTable.id, workOrderTable.taskId))
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(eq(workOrderTable.workspaceId, workspaceId), isLiveOrder, where),
    );
}

function summary(
  row: Awaited<ReturnType<typeof selectOrders>>[number],
): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: `${row.itemNumber} ${row.itemName}`,
    status: row.status,
    path: `production/orders/${row.id}`,
    archived: row.status === "closed" || row.status === "cancelled",
    createdAt: row.createdAt,
    projectId: row.projectId,
  };
}

registerAppRecordType({
  type: WORK_ORDER_RECORD_TYPE,
  appKey: PRODUCTION_APP_KEY,
  permissions: {
    read: { work_order: ["read"] },
    update: { work_order: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectOrders(
      workspaceId,
      inArray(workOrderTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, summary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectOrders(
      workspaceId,
      sql`lower(${workOrderTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectOrders(
      workspaceId,
      or(
        ilike(workOrderTable.number, pattern),
        ilike(workOrderTable.reference, pattern),
        ilike(workOrderTable.customerName, pattern),
        ilike(itemTable.number, pattern),
        ilike(itemTable.name, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${workOrderTable.number}) = lower(${text})`),
        desc(workOrderTable.createdAt),
      )
      .limit(Math.min(Math.max(limit, 1), SEARCH_MAX));
    return rows.map(summary);
  },
  pdfDocuments: [travelerDocument],
  exportList: {
    fileName: "work-orders",
    columns: [
      "number",
      "status",
      "priority",
      "item",
      "item_revision",
      "item_name",
      "quantity",
      "unit",
      "completed_quantity",
      "scrapped_quantity",
      "received_quantity",
      "start_date",
      "due_date",
      "late",
      "project",
      "site",
      "current_operation",
      "operations_done",
      "operations",
      "customer",
      "reference",
      "created_at",
    ],
    rows: async (workspaceId, query, limit, viewer) => {
      // A filter that doesn't parse is left out, not refused.
      const filter: OrderFilter = Object.fromEntries(
        Object.entries(filterFields).flatMap(([key, field]) => {
          const parsed = field.safeParse(query[key]);
          return query[key] && parsed.success ? [[key, parsed.data]] : [];
        }),
      );
      const orders = await exportOrders(
        { workspaceId, hiddenProjectIds: [...viewer.hiddenProjectIds] },
        filter,
        limit,
      );
      return orders.map((order) => [
        order.number,
        order.status,
        order.priority,
        order.item.number,
        order.item.revision,
        order.item.name,
        order.quantity,
        order.item.unit,
        order.completedQuantity,
        order.scrappedQuantity,
        order.receivedQuantity,
        order.startDate ?? "",
        order.dueDate ?? "",
        order.late ? "yes" : "",
        order.project.name,
        order.site?.name ?? "",
        order.currentOperation ?? "",
        order.doneOperationCount,
        order.operationCount,
        order.customerName ?? "",
        order.reference ?? "",
        order.createdAt.toISOString(),
      ]);
    },
  },
});

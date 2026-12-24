import { and, eq, inArray } from "drizzle-orm";
import db from "../../database";
import {
  WORK_ORDER_PRIORITIES,
  type WorkOrderPriority,
  workOrderTable,
} from "../../database/schema";
import { WORK_ORDER_RECORD_TYPE } from "../../production/types";
import type { PreparedTaskCreate } from "../../task/controllers/create-task";
import { createWorkOrder } from "../../work-order/service";
import { cellProblem } from "../problems";
import {
  type ImportColumn,
  parseImportTable,
  type RecordImportDefinition,
  type RecordImportReport,
} from "../service";
import {
  checkOrderRow,
  findNamed,
  finishOrderImport,
  groupsToWrite,
  type ItemFinder,
  loadExisting,
  loadItemIndex,
  loadSiteIndex,
  MAX_WORK_ORDER_IMPORT_ROWS,
  type OrderContext,
  type OrderRowValue,
  orderReport,
  readDate,
  readQuantity,
  readText,
  sourceKeys,
  token,
  writeOrders,
} from "./common";

// Open work orders from another system: a row per order, with what is
// still to make. Each becomes a draft through the work order's own create
// function: its task lands in the Production settings' project and the
// item's active method is copied onto it.

export const WORK_ORDER_IMPORT_COLUMNS = [
  {
    key: "order",
    required: true,
    aliases: ["order_number", "order_no", "work_order", "job", "job_number"],
  },
  {
    key: "item",
    required: true,
    aliases: ["item_number", "part_number", "sku"],
  },
  {
    key: "quantity",
    decimal: true,
    required: true,
    aliases: ["qty", "open_quantity", "quantity_open", "to_make"],
  },
  { key: "start_date" },
  { key: "due_date", aliases: ["need_date"] },
  { key: "priority" },
  { key: "site" },
  { key: "reference", aliases: ["customer_reference", "sales_order"] },
  { key: "customer", aliases: ["customer_name"] },
  { key: "notes" },
] as const satisfies readonly ImportColumn<string>[];
type Column = (typeof WORK_ORDER_IMPORT_COLUMNS)[number]["key"];

type Order = {
  itemId: string;
  quantity: string;
  startDate: string | null;
  dueDate: string | null;
  priority: WorkOrderPriority;
  siteId: string | undefined;
  reference: string | null;
  customerName: string | null;
  notes: string | null;
};
type Lookups = {
  item: ItemFinder;
  sites: Awaited<ReturnType<typeof loadSiteIndex>>;
};
type Context = OrderContext<Order, true, Lookups>;

function aliveOrders(workspaceId: string) {
  return async (ids: string[]) => {
    if (ids.length === 0) return new Map<string, string>();
    const rows = await db
      .select({ id: workOrderTable.id, number: workOrderTable.number })
      .from(workOrderTable)
      .where(
        and(
          eq(workOrderTable.workspaceId, workspaceId),
          inArray(workOrderTable.id, ids),
        ),
      );
    return new Map(rows.map((row) => [row.id, row.number]));
  };
}

function checkRow(
  cells: Record<Column, string>,
  context: Context,
  row: number,
) {
  const { lookups } = context;
  return checkOrderRow<Order, true, Lookups>({
    cells,
    context,
    row,
    headerColumns: [],
    readHeader: (fail) => {
      const item = cells.item ? lookups.item(cells.item, "item", fail) : null;
      if (!cells.item) fail("item", "required");
      const quantity = readQuantity(cells, "quantity", fail);
      const startDate = readDate(cells, "start_date", fail);
      const dueDate = readDate(cells, "due_date", fail);
      let priority: WorkOrderPriority = "normal";
      if (cells.priority) {
        const typed = token(cells.priority) as WorkOrderPriority;
        if (WORK_ORDER_PRIORITIES.includes(typed)) priority = typed;
        else
          fail("priority", "one_of", {
            options: WORK_ORDER_PRIORITIES.join(", "),
          });
      }
      const siteId = cells.site
        ? (findNamed(lookups.sites, cells.site, "site", fail) ?? undefined)
        : undefined;
      const order = {
        startDate,
        dueDate,
        priority,
        siteId,
        reference: readText(cells, "reference", 200, fail),
        customerName: readText(cells, "customer", 200, fail),
        notes: readText(cells, "notes", 5_000, fail),
      };
      return item && quantity ? { ...order, itemId: item.id, quantity } : null;
    },
    readLine: () => true,
  });
}

/**
 * Open work orders from a CSV file, as drafts. The caller has checked
 * work_order:create, the Production app and task:create in `project`,
 * which is null when the Production settings name no project for new
 * orders.
 */
export async function importWorkOrders(input: {
  workspaceId: string;
  userId: string;
  csv: string;
  dryRun?: boolean;
  project: { projectId: string; prepared: PreparedTaskCreate } | null;
}) {
  const { workspaceId, userId, project } = input;
  if (!project) {
    const report: RecordImportReport = {
      dryRun: input.dryRun ?? false,
      committed: false,
      total: 0,
      create: 0,
      update: 0,
      skip: 0,
      created: 0,
      updated: 0,
      ignoredColumns: [],
      problems: [{ row: 0, ...cellProblem(null, "project_needed") }],
    };
    return orderReport(report, null);
  }
  let context: Context | null = null;
  const write = (trial: boolean) =>
    writeOrders({
      workspaceId,
      userId,
      scope: "production.order_import",
      recordType: WORK_ORDER_RECORD_TYPE,
      groups: context ? groupsToWrite(context.groups) : [],
      alive: aliveOrders(workspaceId),
      trial,
      create: (posting, { header }) =>
        createWorkOrder(posting, {
          workspaceId,
          userId,
          ...header,
          projectId: project.projectId,
          prepared: project.prepared,
        }),
    });
  const definition: RecordImportDefinition<
    Column,
    OrderRowValue<true>,
    Context
  > = {
    columns: WORK_ORDER_IMPORT_COLUMNS,
    maxRows: MAX_WORK_ORDER_IMPORT_ROWS,
    rowKey: (cells) => cells.order.trim() || null,
    prepare: async () => {
      const { rows } = parseImportTable(
        input.csv,
        WORK_ORDER_IMPORT_COLUMNS,
        MAX_WORK_ORDER_IMPORT_ROWS,
      );
      const [item, sites, existing] = await Promise.all([
        loadItemIndex(workspaceId),
        loadSiteIndex(workspaceId),
        loadExisting({
          workspaceId,
          recordType: WORK_ORDER_RECORD_TYPE,
          keys: sourceKeys(rows),
          alive: aliveOrders(workspaceId),
        }),
      ]);
      context = {
        workspaceId,
        lookups: { item, sites },
        existing,
        groups: new Map(),
      };
      return context;
    },
    check: (cells, ctx, _present, row) => checkRow(cells, ctx, row),
    commit: async () => {
      const { created } = await write(false);
      return { created, updated: 0 };
    },
  };
  return finishOrderImport(definition, input, () => context, write);
}

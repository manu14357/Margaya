import {
  and,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import {
  type AppRecordSummary,
  registerAppRecordType,
} from "../app-record/registry";
import db from "../database";
import {
  maintenanceOrderTable,
  maintenancePlanTable,
  taskTable,
  workCenterTable,
} from "../database/schema";
import { escapeLikePattern } from "../search/like-pattern";
import { orderExport } from "./exports";
import { MAINTENANCE_APP_KEY } from "./types";

// The Maintenance app's record types for the shared services (task links,
// history, search, scan lookup). An order's title is its task's, so orders
// read through a join, and an order whose task is in the trash is left out.
// Every query is scoped by workspace; summaries carry display text only.

const SEARCH_MAX = 50;
const clampLimit = (limit: number) => Math.min(Math.max(limit, 1), SEARCH_MAX);

type OrderSummaryRow = {
  id: string;
  number: string;
  title: string;
  status: string;
  createdAt: Date;
  projectId: string;
};

function orderSummary(row: OrderSummaryRow): AppRecordSummary {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    status: row.status,
    path: `maintenance/orders/${row.id}`,
    archived: row.status === "completed" || row.status === "cancelled",
    createdAt: row.createdAt,
    // An order lives in its task's project; callers who can't see that
    // project never see the order.
    projectId: row.projectId,
  };
}

function selectOrders(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: maintenanceOrderTable.id,
      number: maintenanceOrderTable.number,
      title: taskTable.title,
      status: maintenanceOrderTable.lastStatus,
      createdAt: maintenanceOrderTable.createdAt,
      projectId: taskTable.projectId,
    })
    .from(maintenanceOrderTable)
    .innerJoin(taskTable, eq(taskTable.id, maintenanceOrderTable.taskId))
    .where(
      and(
        eq(maintenanceOrderTable.workspaceId, workspaceId),
        isNull(taskTable.deletedAt),
        where,
      ),
    );
}

registerAppRecordType({
  type: "maintenance_order",
  appKey: MAINTENANCE_APP_KEY,
  permissions: {
    read: { maintenance: ["read"] },
    update: { maintenance: ["update"] },
  },
  exportList: orderExport,
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectOrders(
      workspaceId,
      inArray(maintenanceOrderTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, orderSummary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectOrders(
      workspaceId,
      sql`lower(${maintenanceOrderTable.number}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const pattern = `%${escapeLikePattern(text)}%`;
    const rows = await selectOrders(
      workspaceId,
      or(
        ilike(maintenanceOrderTable.number, pattern),
        ilike(taskTable.title, pattern),
      ),
    )
      .orderBy(
        desc(sql`lower(${maintenanceOrderTable.number}) = lower(${text})`),
        desc(maintenanceOrderTable.createdAt),
      )
      .limit(clampLimit(limit));
    return rows.map(orderSummary);
  },
});

type NamedRow = {
  id: string;
  name: string;
  active: boolean;
  createdAt: Date;
};

function workCenterSummary(
  row: NamedRow & { down: boolean },
): AppRecordSummary {
  return {
    id: row.id,
    number: null,
    title: row.name,
    status: !row.active ? "inactive" : row.down ? "down" : "up",
    path: `maintenance/work-centers/${row.id}`,
    archived: !row.active,
    createdAt: row.createdAt,
  };
}

function selectWorkCenters(workspaceId: string, where: SQL | undefined) {
  return db
    .select({
      id: workCenterTable.id,
      name: workCenterTable.name,
      active: workCenterTable.active,
      createdAt: workCenterTable.createdAt,
      down: sql<boolean>`${workCenterTable.downSince} is not null`,
    })
    .from(workCenterTable)
    .where(and(eq(workCenterTable.workspaceId, workspaceId), where));
}

registerAppRecordType({
  type: "work_center",
  appKey: MAINTENANCE_APP_KEY,
  permissions: {
    read: { work_center: ["read"] },
    update: { work_center: ["manage"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await selectWorkCenters(
      workspaceId,
      inArray(workCenterTable.id, [...ids]),
    );
    return new Map(rows.map((row) => [row.id, workCenterSummary(row)]));
  },
  findByNumber: async (workspaceId, code) => {
    const rows = await selectWorkCenters(
      workspaceId,
      sql`lower(${workCenterTable.name}) = lower(${code})`,
    ).limit(5);
    return rows.map((row) => row.id);
  },
  search: async (workspaceId, text, limit) => {
    const rows = await selectWorkCenters(
      workspaceId,
      ilike(workCenterTable.name, `%${escapeLikePattern(text)}%`),
    )
      .orderBy(
        desc(sql`lower(${workCenterTable.name}) = lower(${text})`),
        workCenterTable.name,
      )
      .limit(clampLimit(limit));
    return rows.map(workCenterSummary);
  },
});

registerAppRecordType({
  type: "maintenance_plan",
  appKey: MAINTENANCE_APP_KEY,
  permissions: {
    read: { maintenance: ["read"] },
    update: { maintenance: ["update"] },
  },
  load: async (workspaceId, ids) => {
    if (ids.length === 0) return new Map();
    const rows = await db
      .select({
        id: maintenancePlanTable.id,
        name: maintenancePlanTable.name,
        active: maintenancePlanTable.active,
        createdAt: maintenancePlanTable.createdAt,
        projectId: maintenancePlanTable.projectId,
      })
      .from(maintenancePlanTable)
      .where(
        and(
          eq(maintenancePlanTable.workspaceId, workspaceId),
          inArray(maintenancePlanTable.id, [...ids]),
        ),
      );
    return new Map(
      rows.map((row): [string, AppRecordSummary] => [
        row.id,
        {
          id: row.id,
          number: null,
          title: row.name,
          status: row.active ? "active" : "paused",
          path: `maintenance/plans/${row.id}`,
          archived: !row.active,
          createdAt: row.createdAt,
          projectId: row.projectId,
        },
      ]),
    );
  },
});

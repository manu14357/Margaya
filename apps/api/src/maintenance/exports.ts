import { inArray } from "drizzle-orm";
import { pickListFilters } from "../app-record/export-filters";
import type { AppRecordExport } from "../app-record/registry";
import db from "../database";
import { projectTable } from "../database/schema";
import { formatTaskKey } from "../task-activity/task-snapshot";
import { listOrders } from "./orders";
import { listOrdersQuery } from "./schema";

// CSV export of the maintenance order list (Export CSV on the Orders tab).
// The query is the list's own filters, so the file matches the screen, and
// orders in projects the viewer can't see are left out. Names, numbers,
// enums and dates only: no notes, parts or costs.

const { limit: _limit, ...orderFilterShape } = listOrdersQuery.shape;

const NO_RIGHTS = { update: false, delete: false };

export const orderExport: AppRecordExport = {
  fileName: "maintenance-orders",
  columns: [
    "number",
    "title",
    "task",
    "project",
    "status",
    "source",
    "severity",
    "impact",
    "takes_offline",
    "work_center",
    "other_work_centers",
    "asset_code",
    "asset",
    "assignee",
    "priority",
    "due_date",
    "planned_start",
    "planned_end",
    "actual_start",
    "actual_end",
    "suspected_failure_mode",
    "actual_failure_mode",
    "from_floor",
    "created_at",
  ],
  rows: async (workspaceId, query, limit, viewer) => {
    const filter = pickListFilters(orderFilterShape, query);
    const { items } = await listOrders(
      workspaceId,
      { ...filter, limit },
      [...viewer.hiddenProjectIds],
      NO_RIGHTS,
    );
    const projectIds = [...new Set(items.map((order) => order.task.projectId))];
    const projects =
      projectIds.length === 0
        ? []
        : await db
            .select({ id: projectTable.id, name: projectTable.name })
            .from(projectTable)
            .where(inArray(projectTable.id, projectIds));
    const projectName = new Map(projects.map((row) => [row.id, row.name]));
    return items.map((order) => [
      order.number,
      order.task.title,
      formatTaskKey(order.task.projectSlug, order.task.number),
      projectName.get(order.task.projectId) ?? null,
      order.status,
      order.source,
      order.severity,
      order.impact,
      order.takesOffline,
      order.workCenter?.name ?? null,
      order.extraWorkCenters.map((workCenter) => workCenter.name),
      order.asset?.code ?? null,
      order.asset?.name ?? null,
      order.task.assigneeName,
      order.task.priority,
      order.task.dueDate,
      order.plannedStart,
      order.plannedEnd,
      order.actualStart,
      order.actualEnd,
      order.suspectedFailureMode?.name ?? null,
      order.actualFailureMode?.name ?? null,
      order.fromFloor,
      order.createdAt,
    ]);
  },
};

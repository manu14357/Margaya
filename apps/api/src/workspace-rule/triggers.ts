import type { AppKey } from "@margaya/apps";
import { and, eq } from "drizzle-orm";
import { getAppRecordType, type PermissionMap } from "../app-record/registry";
import db from "../database";
import {
  changeRequestTable,
  inspectionRunTable,
  maintenanceOrderTable,
  projectTable,
  taskTable,
} from "../database/schema";
import type { WorkspaceTriggerType } from "./vocabulary";

// From a module event to the record a workspace rule reacts to. The events
// carry ids only (never titles, notes or costs); the engine loads what it
// shows from the record itself, as it is now.

export type RecordType =
  | "quality_issue"
  | "inspection_run"
  | "maintenance_order"
  | "item"
  | "change_request"
  | "inventory_lot"
  | "lot_recall"
  | "work_order"
  | "sales_quote"
  | "sales_order"
  | "service_job"
  | "service_return"
  | "member_skill"
  | "time_week"
  | "purchase_order"
  | "inventory_document"
  | "inspection_lot"
  | "sales_invoice"
  | "supplier_bill";

/** What an event says about its record: ids and flags, nothing else. */
export type TriggerHit = {
  type: WorkspaceTriggerType;
  workspaceId: string;
  recordType: RecordType;
  recordId: string;
  /** The project of the record's task, when the event names one. */
  projectId: string | null;
  taskId: string | null;
  /** inspection_failed: a critical item failed. */
  criticalFailed?: boolean;
  /** inspection_failed: the checklist's name (the run has no title). */
  checklistName?: string | null;
};

type RecordKind = {
  /** The app that must be on; null for core features (inspections). */
  appKey: AppKey | null;
  /** What a person needs to read such a record. */
  read: PermissionMap;
};

/**
 * Fallbacks for record types the app-record registry does not know (yet);
 * a registered type's own app and read permission win.
 */
const RECORD_KINDS: Record<RecordType, RecordKind> = {
  quality_issue: { appKey: "quality", read: { quality_issue: ["read"] } },
  // Inspection runs live on tasks: reading the task is reading the run.
  inspection_run: { appKey: null, read: { task: ["read"] } },
  maintenance_order: { appKey: "maintenance", read: { maintenance: ["read"] } },
  item: { appKey: "items", read: { item: ["read"] } },
  change_request: { appKey: "items", read: { change_request: ["read"] } },
  inventory_lot: { appKey: "lots", read: { lot: ["read"] } },
  lot_recall: { appKey: "lots", read: { lot: ["read"] } },
  work_order: { appKey: "production", read: { work_order: ["read"] } },
  sales_quote: { appKey: "sales", read: { sales_quote: ["read"] } },
  sales_order: { appKey: "sales", read: { sales_order: ["read"] } },
  service_job: { appKey: "service", read: { service_job: ["read"] } },
  service_return: {
    appKey: "service",
    read: { service_return: ["read"] },
  },
  member_skill: { appKey: "people", read: { skill: ["read"] } },
  time_week: { appKey: "people", read: { time_week: ["approve"] } },
  purchase_order: {
    appKey: "purchasing",
    read: { purchase_order: ["read"] },
  },
  inventory_document: { appKey: "inventory", read: { stock: ["read"] } },
  inspection_lot: { appKey: "quality", read: { inspection_plan: ["read"] } },
  sales_invoice: { appKey: "sales", read: { sales_invoice: ["read"] } },
  supplier_bill: { appKey: "purchasing", read: { supplier_bill: ["read"] } },
};

export function recordKind(recordType: RecordType): RecordKind {
  const registered = getAppRecordType(recordType);
  return registered
    ? { appKey: registered.appKey, read: registered.permissions.read }
    : RECORD_KINDS[recordType];
}

/** The record as the engine and the rule texts see it. */
export type LoadedRecord = {
  hit: TriggerHit;
  number: string | null;
  title: string;
  /** Its page below the workspace ("quality/issues/abc"), when it has one. */
  path: string | null;
  /** Every project the record is tied to (its own and its task's). */
  projectIds: string[];
  /** The record's own task, live and in a live project; null otherwise. */
  task: { id: string; projectId: string; title: string } | null;
};

async function liveTask(taskId: string | null, workspaceId: string) {
  if (!taskId) return null;
  const [row] = await db
    .select({
      id: taskTable.id,
      projectId: taskTable.projectId,
      title: taskTable.title,
      deletedAt: taskTable.deletedAt,
      projectDeletedAt: projectTable.deletedAt,
      projectArchivedAt: projectTable.archivedAt,
    })
    .from(taskTable)
    .innerJoin(projectTable, eq(projectTable.id, taskTable.projectId))
    .where(
      and(eq(taskTable.id, taskId), eq(projectTable.workspaceId, workspaceId)),
    )
    .limit(1);
  if (!row || row.deletedAt || row.projectDeletedAt || row.projectArchivedAt) {
    return null;
  }
  return { id: row.id, projectId: row.projectId, title: row.title };
}

/** The record's number, title and projects now; null once it is gone. */
export async function loadRecord(
  hit: TriggerHit,
): Promise<LoadedRecord | null> {
  const { workspaceId, recordId } = hit;
  let number: string | null = null;
  let title = "";
  let path: string | null = null;
  let taskId = hit.taskId;
  const projectIds = new Set<string>();

  const registered = getAppRecordType(hit.recordType);
  if (registered) {
    const summary = (await registered.load(workspaceId, [recordId])).get(
      recordId,
    );
    if (!summary) return null;
    number = summary.number;
    title = summary.title;
    path = summary.path;
    if (summary.projectId) projectIds.add(summary.projectId);
  } else if (hit.recordType === "change_request") {
    const [row] = await db
      .select({
        number: changeRequestTable.number,
        taskId: changeRequestTable.taskId,
      })
      .from(changeRequestTable)
      .where(
        and(
          eq(changeRequestTable.id, recordId),
          eq(changeRequestTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    number = row.number;
    taskId = row.taskId;
  } else if (hit.recordType === "inspection_run") {
    const [row] = await db
      .select({
        projectId: inspectionRunTable.projectId,
        taskId: inspectionRunTable.taskId,
      })
      .from(inspectionRunTable)
      .where(
        and(
          eq(inspectionRunTable.id, recordId),
          eq(inspectionRunTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    projectIds.add(row.projectId);
    taskId = row.taskId;
    title = hit.checklistName ?? "";
    path = `project/${row.projectId}/inspections/${recordId}`;
  } else if (hit.recordType === "maintenance_order") {
    // Only while the maintenance app has not registered its type.
    const [row] = await db
      .select({ taskId: maintenanceOrderTable.taskId })
      .from(maintenanceOrderTable)
      .where(
        and(
          eq(maintenanceOrderTable.id, recordId),
          eq(maintenanceOrderTable.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    if (!row) return null;
    taskId = row.taskId;
  } else {
    // An unregistered item type: nothing to show, nothing to check.
    return null;
  }

  const task = await liveTask(taskId, workspaceId);
  if (task) {
    projectIds.add(task.projectId);
    if (!title) title = task.title;
  } else if (taskId) {
    // The task is gone or hidden in the bin: its project still counts.
    const [row] = await db
      .select({ projectId: taskTable.projectId })
      .from(taskTable)
      .where(eq(taskTable.id, taskId))
      .limit(1);
    if (row) projectIds.add(row.projectId);
  }
  if (hit.projectId) projectIds.add(hit.projectId);
  return {
    hit,
    number,
    title: title.slice(0, 200),
    path,
    projectIds: [...projectIds],
    task,
  };
}

/** The current impact of a maintenance order, for "set to down". */
export async function orderImpact(
  workspaceId: string,
  orderId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ impact: maintenanceOrderTable.impact })
    .from(maintenanceOrderTable)
    .where(
      and(
        eq(maintenanceOrderTable.id, orderId),
        eq(maintenanceOrderTable.workspaceId, workspaceId),
      ),
    )
    .limit(1);
  return row?.impact ?? null;
}

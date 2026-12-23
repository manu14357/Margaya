import { and, eq, isNull } from "drizzle-orm";
import db from "../database";
import {
  type MachineState,
  machineStateLogTable,
  maintenanceSettingsTable,
  projectTable,
  siteTable,
  userTable,
  workCenterTable,
} from "../database/schema";
import { heldDownSql, refreshDownState } from "../maintenance/down-state";
import {
  insertOrderInTransaction,
  publishOrderCreated,
} from "../maintenance/orders";
import { pdfTranslator } from "../pdf/text";
import { archivedTaskLanding } from "../task/archive";
import {
  insertTaskInTransaction,
  type PreparedTaskCreate,
  publishTaskCreated,
} from "../task/controllers/create-task";
import type { Transaction } from "../utils/posting";
import { getWorkspaceTimezone, resolveTimezone } from "../utils/timezone";
import { lockSource } from "./source-row";

// A machine that reports a fault for longer than its setting raises a
// maintenance request, like someone on the floor would: a task in the
// request project with a "down" order. Once per fault, and not when an open
// order already holds the work center down.

const DOWN: MachineState = "down";

async function requestProject(tx: Transaction, workspaceId: string) {
  const [row] = await tx
    .select({ id: projectTable.id })
    .from(maintenanceSettingsTable)
    .innerJoin(
      projectTable,
      eq(projectTable.id, maintenanceSettingsTable.requestProjectId),
    )
    .where(
      and(
        eq(maintenanceSettingsTable.workspaceId, workspaceId),
        isNull(projectTable.deletedAt),
        isNull(projectTable.archivedAt),
      ),
    );
  return row?.id ?? null;
}

/** Returns whether a request was raised. */
export async function requestMaintenance(
  sourceId: string,
  now: Date,
): Promise<boolean> {
  const raised = await db.transaction(async (tx) => {
    const source = await lockSource(tx, sourceId);
    if (
      !source?.active ||
      source.state !== DOWN ||
      source.requestAfterMinutes === null
    ) {
      return null;
    }
    const { workspaceId, workCenterId } = source;
    const [fault] = await tx
      .select()
      .from(machineStateLogTable)
      .where(
        and(
          eq(machineStateLogTable.sourceId, sourceId),
          isNull(machineStateLogTable.endedAt),
          isNull(machineStateLogTable.requestedAt),
        ),
      );
    if (
      fault?.state !== DOWN ||
      now.getTime() - fault.startedAt.getTime() <
        source.requestAfterMinutes * 60_000
    ) {
      return null;
    }
    const [center] = await tx
      .select({
        name: workCenterTable.name,
        assetId: workCenterTable.registerItemId,
        timezone: siteTable.timezone,
        held: heldDownSql(workCenterTable.id).mapWith(Boolean),
      })
      .from(workCenterTable)
      .leftJoin(siteTable, eq(siteTable.id, workCenterTable.siteId))
      .where(eq(workCenterTable.id, workCenterId));
    const projectId = await requestProject(tx, workspaceId);
    // Without a project there is nowhere to put it; picking one later helps
    // the faults that still last.
    if (!center || !projectId) return null;
    await tx
      .update(machineStateLogTable)
      .set({ requestedAt: now })
      .where(eq(machineStateLogTable.id, fault.id));
    if (center.held) return null;

    // In the language of whoever set the machine up.
    const [author] = source.createdBy
      ? await tx
          .select({ locale: userTable.locale })
          .from(userTable)
          .where(eq(userTable.id, source.createdBy))
      : [];
    const locale = author?.locale ?? "en-US";
    const t = pdfTranslator(locale);
    const values = {
      workCenter: center.name,
      machine: source.name,
      note: fault.note ?? "",
      since: new Intl.DateTimeFormat(locale, {
        dateStyle: "medium",
        timeStyle: "short",
        timeZone: center.timezone
          ? resolveTimezone(center.timezone)
          : await getWorkspaceTimezone(workspaceId, tx),
      }).format(fault.startedAt),
    };
    const landing = await archivedTaskLanding(tx, projectId, "entry");
    const prepared: PreparedTaskCreate = {
      projectId,
      currentUserId: "",
      title: t("maintenance:machines.request.title", values).slice(0, 500),
      description: fault.note
        ? t("maintenance:machines.request.descriptionNote", values)
        : t("maintenance:machines.request.description", values),
      status: landing.status,
      column: landing.columnId
        ? { id: landing.columnId, group: landing.group }
        : undefined,
      archived: false,
      priority: "urgent",
      startDate: null,
      dueDate: null,
      assigneeIds: [],
      assigneeName: undefined,
      customFields: [],
      estimatePointId: null,
      isMilestone: false,
    };
    const task = await insertTaskInTransaction(tx, prepared);
    const order = await insertOrderInTransaction(tx, {
      workspaceId,
      projectId,
      taskId: task.id,
      userId: null,
      source: "reactive",
      severity: "support_required",
      impact: "down",
      takesOffline: false,
      workCenterId,
      extraWorkCenterIds: [],
      assetId: center.assetId,
      plannedStart: null,
      plannedEnd: null,
      suspectedFailureModeId: null,
    });
    return { task, prepared, order, projectId, workspaceId, workCenterId };
  });
  if (!raised) return false;
  await publishTaskCreated(raised.task, raised.prepared, {
    source: "maintenance",
  });
  await publishOrderCreated(raised.order, raised.projectId, null);
  await refreshDownState(raised.workspaceId, [raised.workCenterId], null);
  return true;
}

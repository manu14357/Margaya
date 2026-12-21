import { roundDecimal } from "@margaya/apps";
import { and, eq, isNull } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  columnTable,
  type FinishShortMode,
  productionSettingsTable,
  productionStatusColumnTable,
  projectTable,
  type StartGateMode,
  siteTable,
  type WithinToleranceMode,
  WORK_ORDER_STATUSES,
  type WorkOrderStatus,
} from "../database/schema";
import { publishEvent } from "../events";
import type { Executor } from "../inventory/catalog";
import { notHiddenProject } from "../project/visibility";
import { diffFields } from "../record-event/service";
import { landingColumns } from "../task/landing";
import { usualColumn } from "./task-card";

export type ProductionSettings = {
  defaultProjectId: string | null;
  defaultSiteId: string | null;
  finishShort: FinishShortMode;
  startEarly: StartGateMode;
  overCompletionTolerancePct: string;
  overCompletionWithin: WithinToleranceMode;
  overIssueTolerancePct: string;
  overIssueWithin: WithinToleranceMode;
  autoFinish: boolean;
  requireTrackedScan: boolean;
  requireRecordReview: boolean;
  requireStopReason: boolean;
  backflushScrap: boolean;
  /** When a serial item's order gets its serial numbers. */
  serialTiming: "release" | "start" | "finish";
};

/** The workspace's production settings, or the defaults before anyone saved. */
export async function loadProductionSettings(
  executor: Executor,
  workspaceId: string,
): Promise<ProductionSettings> {
  const [row] = await executor
    .select()
    .from(productionSettingsTable)
    .where(eq(productionSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return {
    defaultProjectId: row?.defaultProjectId ?? null,
    defaultSiteId: row?.defaultSiteId ?? null,
    finishShort: row?.finishShort ?? "block",
    startEarly: row?.startEarly ?? "block",
    overCompletionTolerancePct: roundDecimal(
      row?.overCompletionTolerancePct ?? "0",
      3,
    ),
    overCompletionWithin: row?.overCompletionWithin ?? "warn",
    overIssueTolerancePct: roundDecimal(row?.overIssueTolerancePct ?? "0", 3),
    overIssueWithin: row?.overIssueWithin ?? "warn",
    autoFinish: row?.autoFinish ?? false,
    requireTrackedScan: row?.requireTrackedScan ?? false,
    requireRecordReview: row?.requireRecordReview ?? false,
    requireStopReason: row?.requireStopReason ?? false,
    backflushScrap: row?.backflushScrap ?? true,
    serialTiming: row?.serialTiming ?? "release",
  };
}

/** The settings with the names of the project and site they point at. */
export async function readProductionSettings(
  workspaceId: string,
  hiddenProjectIds: readonly string[],
) {
  const { defaultProjectId, defaultSiteId, ...settings } =
    await loadProductionSettings(db, workspaceId);
  const [[project], [site]] = await Promise.all([
    db
      .select({ id: projectTable.id, name: projectTable.name })
      .from(projectTable)
      .where(
        and(
          eq(projectTable.id, defaultProjectId ?? ""),
          isNull(projectTable.deletedAt),
          notHiddenProject(projectTable.id, hiddenProjectIds),
        ),
      ),
    db
      .select({ id: siteTable.id, name: siteTable.name })
      .from(siteTable)
      .where(
        and(
          eq(siteTable.id, defaultSiteId ?? ""),
          isNull(siteTable.archivedAt),
        ),
      ),
  ]);
  return {
    ...settings,
    defaultProject: project ?? null,
    defaultSite: site ?? null,
  };
}

export async function saveProductionSettings(input: {
  workspaceId: string;
  userId: string;
  patch: Partial<ProductionSettings>;
}): Promise<void> {
  const { workspaceId, userId, patch } = input;
  const before = await loadProductionSettings(db, workspaceId);
  const values = { ...patch, updatedBy: userId };
  await db
    .insert(productionSettingsTable)
    .values({ workspaceId, ...values })
    .onConflictDoUpdate({
      target: productionSettingsTable.workspaceId,
      set: { ...values, updatedAt: new Date() },
    });
  const changed = Object.keys(
    diffFields(before, { ...before, ...patch }, Object.keys(patch)),
  );
  if (changed.length === 0) return;
  await publishEvent("production.settings_updated", {
    workspaceId,
    userId,
    changed,
  });
}

// --- where an order's task goes ------------------------------------------

/** The project's columns, the chosen one per status and the usual one. */
export async function readStatusColumns(projectId: string) {
  const [columns, names, chosen] = await Promise.all([
    landingColumns(db, projectId),
    db
      .select({ id: columnTable.id, name: columnTable.name })
      .from(columnTable)
      .where(eq(columnTable.projectId, projectId)),
    db
      .select({
        status: productionStatusColumnTable.status,
        columnId: productionStatusColumnTable.columnId,
      })
      .from(productionStatusColumnTable)
      .where(eq(productionStatusColumnTable.projectId, projectId)),
  ]);
  const open = columns.filter((column) => !column.requiresApproval);
  return {
    projectId,
    statuses: WORK_ORDER_STATUSES.map((status) => ({
      status,
      columnId: chosen.find((row) => row.status === status)?.columnId ?? null,
      usualColumnId: usualColumn(open, status)?.id ?? null,
    })),
    columns: columns.map(({ id, requiresApproval }) => ({
      id,
      name: names.find((column) => column.id === id)?.name ?? "",
      requiresApproval,
    })),
  };
}

/** Saves the columns named; null goes back to the usual one. */
export async function saveStatusColumns(input: {
  workspaceId: string;
  userId: string;
  projectId: string;
  columns: Partial<Record<WorkOrderStatus, string | null>>;
}): Promise<void> {
  const { workspaceId, projectId } = input;
  const columns = await landingColumns(db, projectId);
  const changes = Object.entries(input.columns) as [
    WorkOrderStatus,
    string | null,
  ][];
  for (const [status, columnId] of changes) {
    if (columnId === null) continue;
    const column = columns.find(({ id }) => id === columnId);
    if (!column) {
      throw new HTTPException(422, {
        message: `${status}: Unknown column of this project`,
      });
    }
    // The order would stop at the approval; its card has to move freely.
    if (column.requiresApproval) {
      throw new HTTPException(422, {
        message: `${status}: This column asks for an approval`,
      });
    }
  }
  await db.transaction(async (tx) => {
    for (const [status, columnId] of changes) {
      if (columnId === null) {
        await tx
          .delete(productionStatusColumnTable)
          .where(
            and(
              eq(productionStatusColumnTable.projectId, projectId),
              eq(productionStatusColumnTable.status, status),
            ),
          );
        continue;
      }
      await tx
        .insert(productionStatusColumnTable)
        .values({ workspaceId, projectId, status, columnId })
        .onConflictDoUpdate({
          target: [
            productionStatusColumnTable.projectId,
            productionStatusColumnTable.status,
          ],
          set: { columnId },
        });
    }
  });
  if (changes.length > 0) {
    await publishEvent("production.settings_updated", {
      workspaceId,
      userId: input.userId,
      changed: ["statusColumns"],
      projectId,
    });
  }
}

import { asc, eq, or } from "drizzle-orm";
import { HTTPException } from "hono/http-exception";
import db from "../database";
import {
  failureModeTable,
  maintenanceOrderTable,
  maintenanceSettingsTable,
  projectTable,
} from "../database/schema";
import { publishEvent } from "../events";
import { assertProject, cleanName, isUniqueViolation } from "./refs";
import type { FailureModeType } from "./types";

// Failure modes (a named list typed maintenance, quality, operations or
// other) and the app's small settings row.

export type FailureModeRow = typeof failureModeTable.$inferSelect;

export const FAILURE_MODE_NOT_FOUND =
  "Failure mode not found, or not in a workspace you can reach";

export async function loadFailureMode(id: string) {
  const [row] = await db
    .select()
    .from(failureModeTable)
    .where(eq(failureModeTable.id, id))
    .limit(1);
  return row ?? null;
}

function shape(row: FailureModeRow) {
  return { id: row.id, name: row.name, type: row.type, active: row.active };
}

export async function listFailureModes(workspaceId: string) {
  const rows = await db
    .select()
    .from(failureModeTable)
    .where(eq(failureModeTable.workspaceId, workspaceId))
    .orderBy(asc(failureModeTable.name));
  return { items: rows.map(shape) };
}

function conflict(error: unknown): never {
  if (isUniqueViolation(error)) {
    throw new HTTPException(409, {
      message: "Another failure mode already uses that name",
    });
  }
  throw error;
}

async function changed(workspaceId: string, userId: string) {
  await publishEvent("maintenance.failure_modes_changed", {
    workspaceId,
    userId,
  });
}

export async function createFailureMode(
  workspaceId: string,
  userId: string,
  input: { name: string; type?: FailureModeType },
) {
  const [row] = await db
    .insert(failureModeTable)
    .values({
      workspaceId,
      name: cleanName(input.name),
      type: input.type ?? "maintenance",
    })
    .returning()
    .catch(conflict);
  if (!row) throw new Error("failure mode insert returned nothing");
  await changed(workspaceId, userId);
  return shape(row);
}

export async function updateFailureMode(
  current: FailureModeRow,
  userId: string,
  input: { name?: string; type?: FailureModeType; active?: boolean },
) {
  const set = {
    ...(input.name !== undefined ? { name: cleanName(input.name) } : {}),
    ...(input.type !== undefined ? { type: input.type } : {}),
    ...(input.active !== undefined ? { active: input.active } : {}),
  };
  if (Object.keys(set).length === 0) return shape(current);
  const [row] = await db
    .update(failureModeTable)
    .set(set)
    .where(eq(failureModeTable.id, current.id))
    .returning()
    .catch(conflict);
  if (!row) throw new HTTPException(404, { message: FAILURE_MODE_NOT_FOUND });
  await changed(current.workspaceId, userId);
  return shape(row);
}

/**
 * Deletes a failure mode nobody recorded; one that orders name is
 * deactivated instead (409), so their history keeps its words.
 */
export async function deleteFailureMode(
  current: FailureModeRow,
  userId: string,
) {
  const [used] = await db
    .select({ id: maintenanceOrderTable.id })
    .from(maintenanceOrderTable)
    .where(
      or(
        eq(maintenanceOrderTable.suspectedFailureModeId, current.id),
        eq(maintenanceOrderTable.actualFailureModeId, current.id),
      ),
    )
    .limit(1);
  if (used) {
    throw new HTTPException(409, {
      message:
        "Orders already record this failure mode. Deactivate it instead.",
    });
  }
  await db.delete(failureModeTable).where(eq(failureModeTable.id, current.id));
  await changed(current.workspaceId, userId);
  return { id: current.id };
}

// --- settings ---------------------------------------------------------------

export async function getSettings(workspaceId: string) {
  const [row] = await db
    .select({
      requestProjectId: maintenanceSettingsTable.requestProjectId,
      requestProjectName: projectTable.name,
    })
    .from(maintenanceSettingsTable)
    .leftJoin(
      projectTable,
      eq(projectTable.id, maintenanceSettingsTable.requestProjectId),
    )
    .where(eq(maintenanceSettingsTable.workspaceId, workspaceId))
    .limit(1);
  return {
    requestProjectId: row?.requestProjectId ?? null,
    requestProjectName: row?.requestProjectName ?? null,
  };
}

export async function updateSettings(
  workspaceId: string,
  userId: string,
  input: { requestProjectId: string | null },
) {
  if (input.requestProjectId) {
    await assertProject(workspaceId, input.requestProjectId);
  }
  await db
    .insert(maintenanceSettingsTable)
    .values({
      workspaceId,
      requestProjectId: input.requestProjectId,
      updatedBy: userId,
    })
    .onConflictDoUpdate({
      target: maintenanceSettingsTable.workspaceId,
      set: { requestProjectId: input.requestProjectId, updatedBy: userId },
    });
  await publishEvent("maintenance.settings_updated", { workspaceId, userId });
  return getSettings(workspaceId);
}
